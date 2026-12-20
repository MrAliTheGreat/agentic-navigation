import { z } from "zod";
import { type LatLng, MapsError, type MapsProvider, type Place, type Route } from "./provider";

export const LatLngSchema: z.ZodType<LatLng> = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
});

const PlaceSchema: z.ZodType<Place> = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    address: z.string().nullable(),
    location: LatLngSchema,
    types: z.array(z.string()),
    description: z.string().nullable(),
    accessibleParking: z.boolean().nullable(),
});

const RouteSchema: z.ZodType<Route> = z.object({
    distanceM: z.number().int().min(0),
    durationS: z.number().int().min(0),
    path: z.array(LatLngSchema).min(2),
    waypointOrder: z.array(z.number().int().min(0)),
});

// Provider responses are untrusted, so every result is checked before the rest of the server sees it.
export function checkedMapsProvider(provider: MapsProvider): MapsProvider {
    return {
        simulated: provider.simulated,

        async searchPlaces(input) {
            const result = z.array(PlaceSchema).safeParse(await provider.searchPlaces(input));
            if (!result.success) {
                throw new MapsError("bad_response", "The maps provider returned malformed places.");
            }
            return result.data;
        },

        async computeRoute(input) {
            const result = RouteSchema.safeParse(await provider.computeRoute(input));
            const order = result.success ? [...result.data.waypointOrder].sort((a, b) => a - b) : [];
            const coversStops = order.length === input.intermediates.length && order.every((index, i) => index === i);
            if (!result.success || !coversStops) {
                throw new MapsError("bad_response", "The maps provider returned a malformed route.");
            }
            return result.data;
        },
    };
}
