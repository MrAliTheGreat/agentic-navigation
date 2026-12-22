import { type Request, Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { changeTripOnce, confirmTrip, createTrip, deleteAllTrips, deleteTrip, getTrip, listTrips } from "../db/trips";
import { parseRequest } from "../errors";
import { LatLngBody } from "./maps";

const StopBody = z.object({
    id: z.string().min(1).max(300),
    name: z.string().trim().min(1).max(200),
    address: z.string().max(300).nullable().default(null),
    location: LatLngBody,
    minutes: z.number().int().min(0).max(240).default(0),
});

const TripBody = z.object({
    originLabel: z.string().trim().min(1).max(200),
    deadline: z.iso.datetime({ offset: true }).nullable().default(null),
    distanceM: z.number().int().min(0).max(2_000_000),
    durationS: z.number().int().min(0).max(7 * 24 * 3600),
    stops: z.array(StopBody).min(1).max(11),
});

const TripParams = z.object({ id: z.uuid() });
const IdempotencyHeader = z.object({ "idempotency-key": z.string().min(8).max(100) });

function tripIdOf(req: Request) {
    return parseRequest(TripParams, req.params).id;
}

function idempotencyKeyOf(req: Request) {
    return parseRequest(IdempotencyHeader, req.headers)["idempotency-key"];
}

export function tripsRouter(pool: Pool) {
    const router = Router();

    router.post("/trips", async (req, res) => {
        const key = idempotencyKeyOf(req);
        const newTrip = parseRequest(TripBody, req.body);
        const trip = await changeTripOnce(pool, req.userId, key, (client) => createTrip(client, req.userId, newTrip, "confirmed"));
        res.status(201).json({ trip });
    });

    router.post("/trips/:id/confirm", async (req, res) => {
        const key = idempotencyKeyOf(req);
        const tripId = tripIdOf(req);
        const trip = await changeTripOnce(pool, req.userId, key, (client) => confirmTrip(client, req.userId, tripId));
        res.json({ trip });
    });

    router.get("/trips", async (req, res) => {
        res.json({ trips: await listTrips(pool, req.userId) });
    });

    router.get("/trips/:id", async (req, res) => {
        res.json({ trip: await getTrip(pool, req.userId, tripIdOf(req)) });
    });

    router.delete("/trips/:id", async (req, res) => {
        await deleteTrip(pool, req.userId, tripIdOf(req));
        res.status(204).end();
    });

    router.delete("/trips", async (req, res) => {
        await deleteAllTrips(pool, req.userId);
        res.status(204).end();
    });

    return router;
}
