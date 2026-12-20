import polyline from "@googlemaps/polyline-codec";
import { z } from "zod";
import { MapsError, type Place, type SearchPlacesInput } from "../provider";
import { type GoogleClient, postGoogle } from "./request";

const ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
const FIELD_MASK = [
    "places.id",
    "places.displayName",
    "places.formattedAddress",
    "places.location",
    "places.types",
    "places.accessibilityOptions",
].join(",");
const MAX_RESULTS = 5;
const NEAR_RADIUS_M = 10_000;

// Only the parts we use. No matches may come back as {} instead of an empty list.
const TextSearchResponse = z.object({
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

function requestBody({ text, near, alongPath, type }: SearchPlacesInput) {
    const body: Record<string, unknown> = { textQuery: text, pageSize: MAX_RESULTS, languageCode: "en" };
    if (type) {
        body.includedType = type;
        body.strictTypeFiltering = true;
    }
    if (alongPath && alongPath.length > 1) {
        body.searchAlongRouteParameters = { polyline: { encodedPolyline: polyline.encode(alongPath) } };
    } else if (near) {
        body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: NEAR_RADIUS_M } };
    }
    return body;
}

export async function searchGooglePlaces(client: GoogleClient, input: SearchPlacesInput): Promise<Place[]> {
    const parsed = TextSearchResponse.safeParse(await postGoogle(client, ENDPOINT, FIELD_MASK, requestBody(input)));
    if (!parsed.success) {
        throw new MapsError("bad_response", "Google Maps returned places in an unexpected shape.");
    }
    return parsed.data.places.map((place) => ({
        id: place.id,
        name: place.displayName.text,
        address: place.formattedAddress ?? null,
        location: { lat: place.location.latitude, lng: place.location.longitude },
        types: place.types,
        description: null,
        accessibleParking: place.accessibilityOptions?.wheelchairAccessibleParking ?? null,
    }));
}
