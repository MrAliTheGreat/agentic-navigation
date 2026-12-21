import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { createConversationStore } from "../ai/conversations";
import type { ModelAdapter } from "../ai/model";
import { PROMPT_VERSION, planTrip } from "../ai/planner";
import { withTransaction } from "../db/pool";
import { saveTrace } from "../db/traces";
import { createTrip, getTrip } from "../db/trips";
import { HttpError, parseRequest } from "../errors";
import type { MapsProvider } from "../maps/provider";
import { LatLngBody } from "./maps";
import { limitPerMinute } from "./rate-limit";

const PlanBody = z.object({
    message: z.string().trim().min(1).max(500),
    origin: z.object({ label: z.string().trim().min(1).max(200), location: LatLngBody }).nullable(),
    utcOffsetMin: z.number().int().min(-720).max(840),
    conversationId: z.uuid().optional(),
    tripId: z.uuid().optional(),
    visitedStops: z.number().int().min(0).max(10).default(0),
});

async function findCurrentTrip(pool: Pool, userId: string, tripId: string, visitedStops: number) {
    const { status, deadline, stops } = await getTrip(pool, userId, tripId);
    if (status !== "confirmed") {
        throw new HttpError(409, "TRIP_CHANGED", "This trip has changed since. Reload the page to see the current one.");
    }
    const unknown = { types: [], description: null, accessibleParking: null };
    return { deadline, stops: stops.slice(visitedStops).map(({ placeId, ...stop }: any) => ({ id: placeId, ...stop, ...unknown })) };
}

export function planRouter(pool: Pool, maps: MapsProvider, model: ModelAdapter) {
    const router = Router();
    const conversations = createConversationStore();

    router.post("/plan", limitPerMinute(10, (req) => req.userId), async (req, res) => {
        const { message, origin, utcOffsetMin, conversationId, tripId, visitedStops } = parseRequest(PlanBody, req.body);
        const existing = conversationId ? conversations.find(conversationId, req.userId) : null;
        const conversation = existing ?? conversations.start(req.userId);

        const currentTrip = tripId ? await findCurrentTrip(pool, req.userId, tripId, visitedStops) : undefined;

        const planRequest = { message, origin: origin?.location ?? null, utcOffsetMin, conversation, currentTrip };
        const { reply, trace } = await planTrip(planRequest, model, maps);

        const about = { conversationId: conversation.id, promptVersion: PROMPT_VERSION, model: model.name, outcome: reply.kind };
        const fallbackReason = reply.kind === "fallback" ? reply.reason : undefined;
        await saveTrace(pool, { ...about, ...trace, message, fallbackReason }).catch((err) =>
            console.error(`[${req.id}] The trace wasn't saved:`, err.message),
        );

        const shared = { kind: reply.kind, conversationId: conversation.id, simulated: maps.simulated };
        if (reply.kind === "clarify") {
            const options = reply.options.map(({ ref, place }) => ({ ref, name: place.name, address: place.address }));
            res.json({ ...shared, question: reply.question, options });
        } else if (reply.kind === "proposal") {
            const { stops, route } = reply.trip;
            const newTrip = {
                originLabel: origin!.label,
                deadline: reply.schedule.deadline,
                distanceM: route.distanceM,
                durationS: route.durationS,
                stops: stops.map(({ id, name, address, location, minutes }) => ({ placeId: id, name, address, location, minutes })),
            };
            const trip = await withTransaction(pool, async (client) =>
                getTrip(client, req.userId, await createTrip(client, req.userId, newTrip, "proposed", tripId)),
            );
            res.json({ ...shared, trip, path: route.path, schedule: reply.schedule, unverified: reply.unverified });
        } else {
            console.error(`[${req.id}] The planner fell back:`, reply.reason);
            res.json(shared);
        }
    });

    return router;
}
