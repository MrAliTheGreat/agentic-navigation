import { describe, expect, it, vi } from "vitest";
import { searchGooglePlaces } from "../src/maps/google/places";
import type { GoogleClient } from "../src/maps/google/request";

// No test here reaches Google: fetch is replaced with a stub that returns canned responses.
const TOKEN = "test-token";

function jsonResponse(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function clientReturning(...responses: (Response | Error)[]) {
    const fetch = vi.fn(async () => {
        const next = responses.shift();
        if (!next) throw new Error("No more stubbed responses");
        if (next instanceof Error) throw next;
        return next;
    });
    const client: GoogleClient = { projectId: "test-project", getAccessToken: async () => TOKEN, fetch };
    return { client, fetch };
}

const avalon = {
    id: "ChIJ-avalon",
    displayName: { text: "Avalon Mall", languageCode: "en" },
    formattedAddress: "48 Kenmount Rd, St. John's, NL",
    location: { latitude: 47.5615, longitude: -52.7545 },
    types: ["shopping_mall", "point_of_interest"],
    accessibilityOptions: { wheelchairAccessibleParking: true },
};

describe("searchGooglePlaces", () => {
    it("sends a signed-in Text Search request with a minimal field mask", async () => {
        const { client, fetch } = clientReturning(jsonResponse(200, { places: [avalon] }));

        await searchGooglePlaces(client, { text: "mall", near: { lat: 47.56, lng: -52.71 }, type: "shopping_mall" });

        const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
        const headers = init.headers as Record<string, string>;
        expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
        expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
        expect(headers["X-Goog-User-Project"]).toBe("test-project");
        expect(headers["X-Goog-FieldMask"]).toBe(
            "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.accessibilityOptions",
        );
        expect(JSON.parse(init.body as string)).toEqual({
            textQuery: "mall",
            pageSize: 5,
            languageCode: "en",
            includedType: "shopping_mall",
            strictTypeFiltering: true,
            locationBias: { circle: { center: { latitude: 47.56, longitude: -52.71 }, radius: 10_000 } },
        });
    });

    it("turns Google's places into our Place shape", async () => {
        const noAddress = { ...avalon, id: "ChIJ-other", formattedAddress: undefined, accessibilityOptions: undefined };
        const { client } = clientReturning(jsonResponse(200, { places: [avalon, noAddress] }));

        const places = await searchGooglePlaces(client, { text: "mall" });

        expect(places[0]).toEqual({
            id: "ChIJ-avalon",
            name: "Avalon Mall",
            address: "48 Kenmount Rd, St. John's, NL",
            location: { lat: 47.5615, lng: -52.7545 },
            types: ["shopping_mall", "point_of_interest"],
            description: null,
            accessibleParking: true,
        });
        expect(places[1]).toMatchObject({ address: null, accessibleParking: null });
    });

    it("returns an empty list when Google finds nothing", async () => {
        const { client } = clientReturning(jsonResponse(200, {}));
        expect(await searchGooglePlaces(client, { text: "Eiffel Tower" })).toEqual([]);
    });

    it("searches along a route instead of near a point", async () => {
        const { client, fetch } = clientReturning(jsonResponse(200, { places: [] }));
        const alongPath = [
            { lat: 47.5615, lng: -52.712 },
            { lat: 47.5615, lng: -52.7545 },
        ];

        await searchGooglePlaces(client, { text: "gas", near: alongPath[0], alongPath });

        const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
        expect(body.searchAlongRouteParameters.polyline.encodedPolyline).toEqual(expect.any(String));
        expect(body.locationBias).toBeUndefined();
    });

    it("retries once after a 5xx and then succeeds", async () => {
        const { client, fetch } = clientReturning(jsonResponse(503, { error: { message: "Backend busy" } }), jsonResponse(200, { places: [avalon] }));
        expect(await searchGooglePlaces(client, { text: "mall" })).toHaveLength(1);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("retries a timeout once, then reports it", async () => {
        const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
        const { client, fetch } = clientReturning(timeout, timeout);
        await expect(searchGooglePlaces(client, { text: "mall" })).rejects.toMatchObject({ kind: "timeout" });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("doesn't retry a 4xx, and keeps only the status and Google's message", async () => {
        const { client, fetch } = clientReturning(jsonResponse(400, { error: { message: "Invalid includedType" } }));

        const error = await searchGooglePlaces(client, { text: "mall", type: "spaceport" }).catch((err) => err);

        expect(fetch).toHaveBeenCalledTimes(1);
        expect(error).toMatchObject({ kind: "unavailable", message: "Google Maps returned 400: Invalid includedType" });
        expect(error.message).not.toContain(TOKEN);
    });

    it("rejects places in an unexpected shape", async () => {
        const { client } = clientReturning(jsonResponse(200, { places: [{ id: "x", displayName: { text: "No location" } }] }));
        await expect(searchGooglePlaces(client, { text: "mall" })).rejects.toMatchObject({ kind: "bad_response" });
    });
});
