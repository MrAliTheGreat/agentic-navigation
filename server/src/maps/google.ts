import polyline from "@googlemaps/polyline-codec";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";
import { type LatLng, MapsError, type MapsProvider } from "./provider";

const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";
const ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const PLACE_FIELDS =
    "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.accessibilityOptions";
const ROUTE_FIELDS = "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline";

const TIMEOUT_MS = 5_000;
const MAX_RESULTS = 5;
const NEAR_RADIUS_M = 10_000;

const PlacesResponse = z.object({
    places: z
        .array(
            z.object({
                id: z.string(),
                displayName: z.object({ text: z.string() }),
                formattedAddress: z.string().optional(),
                location: z.object({ latitude: z.number(), longitude: z.number() }),
                types: z.array(z.string()).default([]),
                accessibilityOptions: z.object({ wheelchairAccessibleParking: z.boolean().optional() }).optional(),
            }),
        )
        .default([]),
});

const RoutesResponse = z.object({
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

const auth = new GoogleAuth({ scopes: "https://www.googleapis.com/auth/cloud-platform" });

async function gcloudAccessToken() {
    const token = await auth.getAccessToken().catch((err: Error) => {
        console.error("Google sign-in failed. Run `gcloud auth application-default login`.", err.message);
    });
    if (!token) throw new MapsError("unavailable");
    return token;
}

export function dailyCallLimit(limit: number) {
    let day = "";
    let count = 0;
    return () => {
        const today = new Date().toISOString().slice(0, 10);
        if (today !== day) {
            day = today;
            count = 0;
        }
        if (count >= limit) throw new MapsError("limit_reached");
        count++;
    };
}

export type GoogleMapsOptions = {
    projectId: string;
    dailyLimit: number;
    getAccessToken?: () => Promise<string>;
    fetch?: typeof globalThis.fetch;
};

export function createGoogleMapsProvider({
    projectId,
    dailyLimit,
    getAccessToken = gcloudAccessToken,
    fetch = globalThis.fetch,
}: GoogleMapsOptions): MapsProvider {
    const countCall = dailyCallLimit(dailyLimit);

    async function send(url: string, fields: string, body: object) {
        countCall();
        const token = await getAccessToken();
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                "X-Goog-User-Project": projectId,
                "X-Goog-FieldMask": fields,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        }).catch((err: Error) => {
            throw new MapsError(err.name === "TimeoutError" ? "timeout" : "unavailable");
        });
        if (response.status >= 500) throw new MapsError("unavailable");
        return response;
    }

    async function post<T extends z.ZodType>(url: string, fields: string, body: object, schema: T): Promise<z.output<T>> {
        const response = await send(url, fields, body).catch(() => send(url, fields, body));
        const json = await response.json().catch(() => null);
        if (!response.ok) {
            console.error(`Google Maps returned ${response.status}: ${json?.error?.message}`);
            throw new MapsError("unavailable");
        }
        const parsed = schema.safeParse(json);
        if (!parsed.success) throw new MapsError("bad_response");
        return parsed.data;
    }

    return {
        simulated: false,

        async searchPlaces({ text, near, type }) {
            const { places } = await post(
                PLACES_URL,
                PLACE_FIELDS,
                {
                    textQuery: text,
                    pageSize: MAX_RESULTS,
                    languageCode: "en",
                    ...(type && { includedType: type, strictTypeFiltering: true }),
                    ...(near && {
                        locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: NEAR_RADIUS_M } },
                    }),
                },
                PlacesResponse,
            );
            return places.map((place) => ({
                id: place.id,
                name: place.displayName.text,
                address: place.formattedAddress ?? null,
                location: { lat: place.location.latitude, lng: place.location.longitude },
                types: place.types,
                description: null,
                accessibleParking: place.accessibilityOptions?.wheelchairAccessibleParking ?? null,
            }));
        },

        async computeRoute({ origin, stops }) {
            const waypoint = ({ lat, lng }: LatLng) => ({ location: { latLng: { latitude: lat, longitude: lng } } });
            const { routes } = await post(
                ROUTES_URL,
                ROUTE_FIELDS,
                {
                    origin: waypoint(origin),
                    intermediates: stops.slice(0, -1).map(waypoint),
                    destination: waypoint(stops[stops.length - 1]),
                    travelMode: "DRIVE",
                    routingPreference: "TRAFFIC_UNAWARE",
                    languageCode: "en",
                    units: "METRIC",
                },
                RoutesResponse,
            );
            if (routes.length === 0) throw new MapsError("no_route");
            const [route] = routes;
            return {
                distanceM: Math.round(route.distanceMeters),
                durationS: Math.round(Number.parseFloat(route.duration)),
                path: polyline.decode(route.polyline.encodedPolyline).map(([lat, lng]) => ({ lat, lng })),
            };
        },
    };
}
