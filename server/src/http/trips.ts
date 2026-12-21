import { createHash } from "node:crypto";
import { type Request, type Response, Router } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { changeTripOnce, confirmTrip, createTrip, deleteAllTrips, deleteTrip, getTrip, listTrips } from "../db/trips";
import { HttpError } from "./errors";
import { parseRequest } from "./validate";

const StopBody = z.object({
    category: z.string().max(50).nullable().default(null),
    providerPlaceId: z.string().min(1).max(300),
    name: z.string().trim().min(1).max(200),
    address: z.string().max(300).nullable().default(null),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    dwellMin: z.number().int().min(0).max(240).default(0),
});

const TripBody = z.object({
    originLabel: z.string().trim().min(1).max(200),
    deadline: z.iso.datetime({ offset: true }).nullable().default(null),
    distanceM: z.number().int().min(0).max(2_000_000),
    durationS: z.number().int().min(0).max(7 * 24 * 3600),
    stops: z.array(StopBody).min(1).max(11),
});

const IdempotencyHeader = z.object({ "idempotency-key": z.string().min(8).max(100) });

function tripNotFound() {
    return new HttpError(404, "NOT_FOUND", "Trip not found");
}

// Postgres throws on an id that isn't a UUID, so it's turned away before the query.
function parseTripId(id: string) {
    if (!z.uuid().safeParse(id).success) throw tripNotFound();
    return id;
}

export function tripsRouter(pool: Pool) {
    const router = Router();

    async function sendOnce(
        req: Request,
        res: Response,
        successStatus: number,
        body: unknown,
        change: (client: PoolClient) => Promise<string>,
    ) {
        const key = parseRequest(IdempotencyHeader, req.headers)["idempotency-key"];
        const requestHash = createHash("sha256").update(`${req.method} ${req.path} ${JSON.stringify(body)}`).digest();

        const result = await changeTripOnce(pool, req.userId, { key, requestHash, successStatus }, change);
        if (result === "key_reused") {
            throw new HttpError(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
        }
        if (!result.trip) throw tripNotFound();
        res.status(result.status).json({ trip: result.trip });
    }

    router.post("/trips", async (req, res) => {
        const body = parseRequest(TripBody, req.body);
        await sendOnce(req, res, 201, body, (client) => createTrip(client, req.userId, body, "confirmed"));
    });

    router.post("/trips/:id/confirm", async (req, res) => {
        const tripId = parseTripId(req.params.id);
        await sendOnce(req, res, 200, null, async (client) => {
            const outcome = await confirmTrip(client, req.userId, tripId);
            if (outcome === "not_found") throw tripNotFound();
            if (outcome === "not_proposed") {
                throw new HttpError(409, "TRIP_NOT_PROPOSED", "This plan can't be confirmed anymore. Ask for a new one.");
            }
            if (outcome === "original_changed") {
                throw new HttpError(409, "TRIP_CHANGED", "The trip this plan updates has changed since. Ask for a new plan.");
            }
            return tripId;
        });
    });

    router.get("/trips", async (req, res) => {
        res.json({ trips: await listTrips(pool, req.userId) });
    });

    router.get("/trips/:id", async (req, res) => {
        const trip = await getTrip(pool, req.userId, parseTripId(req.params.id));
        if (!trip) throw tripNotFound();
        res.json({ trip });
    });

    router.delete("/trips/:id", async (req, res) => {
        const deleted = await deleteTrip(pool, req.userId, parseTripId(req.params.id));
        if (!deleted) throw tripNotFound();
        res.status(204).end();
    });

    router.delete("/trips", async (req, res) => {
        await deleteAllTrips(pool, req.userId);
        res.status(204).end();
    });

    return router;
}
