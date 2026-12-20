import polyline from "@googlemaps/polyline-codec";
import { z } from "zod";
import { closestFirstOrder } from "../geo";
import { type ComputeRouteInput, type LatLng, MapsError, type Route } from "../provider";
import { type GoogleClient, postGoogle } from "./request";

const ENDPOINT = "https://routes.googleapis.com/directions/v2:computeRoutes";
const FIELD_MASK = "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline";

// Google leaves out fields whose value is 0, and sends no routes at all when none exists.
const ComputeRoutesResponse = z.object({
    routes: z
        .array(
            z.object({
                distanceMeters: z.number().default(0),
                duration: z.string().regex(/^\d+(\.\d+)?s$/).default("0s"),
                polyline: z.object({ encodedPolyline: z.string() }),
            }),
        )
        .default([]),
});

function waypoint(point: LatLng) {
    return { location: { latLng: { latitude: point.lat, longitude: point.lng } } };
}

export async function computeGoogleRoute(client: GoogleClient, input: ComputeRouteInput): Promise<Route> {
    const { origin, destination, intermediates, optimizeOrder } = input;
    const waypointOrder = optimizeOrder ? closestFirstOrder(origin, intermediates) : intermediates.map((_, index) => index);
    const body = {
        origin: waypoint(origin),
        destination: waypoint(destination),
        intermediates: waypointOrder.map((index) => waypoint(intermediates[index])),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
        languageCode: "en",
        units: "METRIC",
    };

    const parsed = ComputeRoutesResponse.safeParse(await postGoogle(client, ENDPOINT, FIELD_MASK, body));
    if (!parsed.success) {
        throw new MapsError("bad_response", "Google Maps returned a route in an unexpected shape.");
    }
    const route = parsed.data.routes[0];
    if (!route) {
        throw new MapsError("no_route", "No driving route connects these places.");
    }
    return {
        distanceM: Math.round(route.distanceMeters),
        durationS: Math.round(Number.parseFloat(route.duration)),
        // Google sends the route line compressed into a short string; decoding gives back the points.
        path: polyline.decode(route.polyline.encodedPolyline).map(([lat, lng]) => ({ lat, lng })),
        waypointOrder,
    };
}
