import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { createTrip, getTrip, listTrips } from "../db/trips";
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

export function tripsRouter(pool: Pool) {
    const router = Router();

    router.post("/trips", async (req, res) => {
        const body = parseRequest(TripBody, req.body);
        const trip = await createTrip(pool, req.userId, body, "confirmed");
        res.status(201).json({ trip });
    });

    router.get("/trips", async (req, res) => {
        res.json({ trips: await listTrips(pool, req.userId) });
    });

    router.get("/trips/:id", async (req, res) => {
        const isUuid = z.uuid().safeParse(req.params.id).success;
        const trip = isUuid ? await getTrip(pool, req.userId, req.params.id) : null;
        if (!trip) throw new HttpError(404, "NOT_FOUND", "Trip not found");
        res.json({ trip });
    });

    return router;
}
