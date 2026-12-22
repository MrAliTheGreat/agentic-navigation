import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { createConversationStore } from "../ai/conversations";
import type { ModelAdapter } from "../ai/model";
import { planTrip } from "../ai/planner";
import type { CurrentTrip } from "../ai/prompt";
import type { Proposal } from "../ai/tools";
import { withTransaction } from "../db/database";
import { saveTrace } from "../db/traces";
import { createTrip, getTrip } from "../db/trips";
import { HttpError, parseRequest } from "../errors";
import type { MapsProvider } from "../maps/provider";
import { LatLngBody } from "./maps";

const PlanBody = z.object({
    message: z.string().trim().min(1).max(500),
    origin: z.object({ label: z.string().trim().min(1).max(200), location: LatLngBody }).nullable(),
    utcOffsetMin: z.number().int().min(-720).max(840),
    conversationId: z.uuid().optional(),
    tripId: z.uuid().optional(),
    visitedStops: z.number().int().min(0).max(10).default(0),
});

async function findCurrentTrip(pool: Pool, userId: string, tripId: string, visitedStops: number): Promise<CurrentTrip> {
    const trip = await getTrip(pool, userId, tripId);
    if (trip.status !== "confirmed") {
        throw new HttpError(409, "TRIP_CHANGED", "This trip has changed since. Reload the page to see the current one.");
    }
    const notStored = { types: [], description: null, accessibleParking: null };
    const stopsLeft = trip.stops.slice(visitedStops).map((stop) => ({ ...stop, ...notStored }));
    return { stops: stopsLeft, deadline: trip.deadline };
}

function saveProposal(pool: Pool, userId: string, originLabel: string, { trip, schedule }: Proposal, replacesTripId?: string) {
    const { distanceM, durationS } = trip.route;
    const newTrip = { originLabel, deadline: schedule.deadline, distanceM, durationS, stops: trip.stops };
    return withTransaction(pool, (client) => createTrip(client, userId, newTrip, "proposed", replacesTripId));
}

export function planRouter(pool: Pool, maps: MapsProvider, model: ModelAdapter) {
    const router = Router();
    const conversations = createConversationStore();

    router.post("/plan", async (req, res) => {
        const { message, origin, utcOffsetMin, conversationId, tripId, visitedStops } = parseRequest(PlanBody, req.body);
        const conversation = conversations.findOrStart(conversationId, req.userId);
        const currentTrip = tripId ? await findCurrentTrip(pool, req.userId, tripId, visitedStops) : undefined;

        const planRequest = { message, origin: origin?.location ?? null, utcOffsetMin, conversation, currentTrip };
        const { reply, trace } = await planTrip(planRequest, model, maps);
        await saveTrace(pool, conversation.id, message, trace).catch((err) =>
            console.error(`[${req.id}] The trace wasn't saved:`, err.message),
        );

        const shared = { kind: reply.kind, conversationId: conversation.id, simulated: maps.simulated };
        if (reply.kind === "clarify") {
            const options = reply.options.map(({ ref, place }) => ({ ref, name: place.name, address: place.address }));
            res.json({ ...shared, question: reply.question, options });
        } else if (reply.kind === "proposal") {
            const trip = await saveProposal(pool, req.userId, origin!.label, reply, tripId);
            res.json({ ...shared, trip, path: reply.trip.route.path, schedule: reply.schedule, unverified: reply.unverified });
        } else {
            console.error(`[${req.id}] The planner fell back:`, reply.reason);
            res.json(shared);
        }
    });

    return router;
}
