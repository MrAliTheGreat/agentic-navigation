import { Router } from "express";
import { z } from "zod";
import { parseRequest } from "../errors";
import type { MapsProvider } from "../maps/provider";

export const LatLngBody = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const SearchQuery = z.object({
    text: z.string().trim().min(1).max(200),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
});

const RouteBody = z.object({ origin: LatLngBody, stops: z.array(LatLngBody).min(1).max(11) });

export function mapsRouter(maps: MapsProvider) {
    const router = Router();

    router.get("/places/search", async (req, res) => {
        const { text, lat, lng } = parseRequest(SearchQuery, req.query);
        const near = lat !== undefined && lng !== undefined ? { lat, lng } : undefined;
        res.json({ places: await maps.searchPlaces({ text, near }), simulated: maps.simulated });
    });

    router.post("/routes", async (req, res) => {
        const body = parseRequest(RouteBody, req.body);
        res.json({ route: await maps.computeRoute(body), simulated: maps.simulated });
    });

    return router;
}
