import { Router } from "express";
import { z } from "zod";
import { LatLngSchema } from "../maps/checked";
import type { MapsProvider } from "../maps/provider";
import { parseRequest } from "./validate";

const SearchQuery = z
    .object({
        text: z.string().trim().min(1).max(200),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
        type: z.string().regex(/^[a-z_]{1,50}$/).optional(),
    })
    .refine((query) => (query.lat === undefined) === (query.lng === undefined), {
        message: "lat and lng must be given together",
    });

const RouteBody = z.object({
    origin: LatLngSchema,
    destination: LatLngSchema,
    intermediates: z.array(LatLngSchema).max(10).default([]),
    optimizeOrder: z.boolean().default(false),
});

export function mapsRouter(maps: MapsProvider) {
    const router = Router();

    router.get("/places/search", async (req, res) => {
        const query = parseRequest(SearchQuery, req.query);
        const near = query.lat !== undefined && query.lng !== undefined ? { lat: query.lat, lng: query.lng } : undefined;
        const places = await maps.searchPlaces({ text: query.text, near, type: query.type });
        res.json({ places, simulated: maps.simulated });
    });

    router.post("/routes", async (req, res) => {
        const body = parseRequest(RouteBody, req.body);
        const route = await maps.computeRoute(body);
        res.json({ route, simulated: maps.simulated });
    });

    return router;
}
