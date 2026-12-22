import polyline from "@googlemaps/polyline-codec";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiOff } from "../src/ai/model";
import { createApp } from "../src/app";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import { closestFirst, distanceM } from "../src/maps/geo";
import { createGoogleMapsProvider, dailyCallLimit } from "../src/maps/google";
import { createTestPool, downtown, newCookie } from "./helpers";

const mall = { lat: 47.5615, lng: -52.7545 };

describe("geo", () => {
    it("measures a degree as about 111 km to the north, and 75 km to the east in St. John's", () => {
        expect(distanceM({ lat: 47, lng: -52 }, { lat: 48, lng: -52 })).toBeCloseTo(111_195, -1);
        expect(distanceM({ lat: 47.56, lng: -53 }, { lat: 47.56, lng: -52 })).toBeCloseTo(75_000, -2);
    });

    it("orders stops by going to the closest one next", () => {
        const far = { name: "far", location: { lat: 47.5363, lng: -52.7575 } };
        const close = { name: "close", location: { lat: 47.563, lng: -52.7085 } };
        const middle = { name: "middle", location: { lat: 47.55, lng: -52.73 } };
        expect(closestFirst(downtown, [far, close, middle]).map((stop) => stop.name)).toEqual(["close", "middle", "far"]);
    });
});

describe("maps API", () => {
    const pool = createTestPool();

    afterAll(async () => {
        await pool.query("DELETE FROM users");
        await pool.end();
    });

    async function setUp(faults: FakeFaults = {}) {
        const app = createApp({ pool, maps: createFakeMapsProvider(faults), model: aiOff });
        const cookie = await newCookie(app);
        const search = (query: object) => request(app).get("/api/places/search").query(query).set("Cookie", cookie);
        const findRoute = (body: object) => request(app).post("/api/routes").send(body).set("Cookie", cookie);
        return { search, findRoute };
    }

    it("finds places and routes, labelled as simulated", async () => {
        const { search, findRoute } = await setUp();
        const found = await search({ text: "the mall", lat: downtown.lat, lng: downtown.lng });
        expect(found.body).toMatchObject({ simulated: true, places: [{ name: "Torbay Road Mall" }, { name: "Avalon Mall" }, {}] });

        const { route } = (await findRoute({ origin: downtown, stops: [mall] })).body;
        // The simulated car drives in a straight line at 40 km/h.
        expect(route).toEqual({ distanceM: 3189, durationS: 287, path: [downtown, mall] });
    });

    it("rejects bad input with 400, naming the field", async () => {
        const { search, findRoute } = await setUp();
        const answers = [
            [await search({}), "text"],
            [await findRoute({ origin: { lat: 200, lng: 0 }, stops: [mall] }), "origin.lat"],
            [await findRoute({ origin: downtown, stops: Array(12).fill(mall) }), "stops"],
        ] as const;
        for (const [res, field] of answers) {
            expect(res.status).toBe(400);
            expect(res.body.error.message).toContain(field);
        }
    });

    it.each([
        ["unavailable", 502, "MAPS_UNAVAILABLE"],
        ["timeout", 502, "MAPS_TIMEOUT"],
        ["bad_response", 502, "MAPS_BAD_RESPONSE"],
        ["no_route", 422, "MAPS_NO_ROUTE"],
    ] as const)("turns the failure %s into %i with a message for the user", async (kind, status, code) => {
        const { findRoute } = await setUp({ computeRoute: { kind, times: 1 } });
        const res = await findRoute({ origin: downtown, stops: [mall] });
        expect(res.status).toBe(status);
        expect(res.body.error).toEqual({ code, message: expect.stringMatching(/^[A-Z].*\.$/) });
    });
});

// No test here reaches Google: the token and fetch are stubs.
type Answer = { status?: number; body?: unknown } | Error;

function googleAnswering(answers: Answer[], dailyLimit = 100) {
    const fetch = vi.fn(async (_url: any, _init?: RequestInit) => {
        const answer = answers.shift()!;
        if (answer instanceof Error) throw answer;
        return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
    });
    const maps = createGoogleMapsProvider({ projectId: "test-project", dailyLimit, getAccessToken: async () => "test-token", fetch });
    const sent = () => ({
        url: fetch.mock.calls[0][0],
        headers: fetch.mock.calls[0][1]!.headers as Record<string, string>,
        body: JSON.parse(fetch.mock.calls[0][1]!.body as string),
    });
    return { maps, fetch, sent };
}

const gasStation = { lat: 47.563, lng: -52.7085 };
const trip = { origin: downtown, stops: [gasStation, mall] };

const avalon = {
    id: "ChIJ-avalon",
    displayName: { text: "Avalon Mall" },
    formattedAddress: "48 Kenmount Rd",
    location: { latitude: 47.5615, longitude: -52.7545 },
    types: ["shopping_mall"],
    accessibilityOptions: { wheelchairAccessibleParking: true },
};
const route = { distanceMeters: 3200, duration: "290.4s", polyline: { encodedPolyline: polyline.encode([downtown, gasStation, mall]) } };
const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("google searchPlaces", () => {
    it("sends a signed-in request that asks only for the fields we need", async () => {
        const { maps, sent } = googleAnswering([{ body: { places: [avalon] } }]);
        await maps.searchPlaces({ text: "mall", near: downtown, type: "shopping_mall" });

        const { url, headers, body } = sent();
        expect(url).toBe("https://places.googleapis.com/v1/places:searchText");
        expect(headers).toMatchObject({ Authorization: "Bearer test-token", "X-Goog-User-Project": "test-project" });
        // editorialSummary would move every search to a much pricier tier.
        expect(headers["X-Goog-FieldMask"]).toContain("places.displayName");
        expect(headers["X-Goog-FieldMask"]).not.toContain("editorialSummary");
        expect(body).toEqual({
            textQuery: "mall",
            pageSize: 5,
            languageCode: "en",
            includedType: "shopping_mall",
            strictTypeFiltering: true,
            locationBias: { circle: { center: { latitude: 47.5615, longitude: -52.712 }, radius: 10_000 } },
        });
    });

    it("turns Google's places into our own, and nothing found into an empty list", async () => {
        const bare = { ...avalon, formattedAddress: undefined, accessibilityOptions: undefined };
        const { maps } = googleAnswering([{ body: { places: [avalon, bare] } }, { body: {} }]);

        const places = await maps.searchPlaces({ text: "mall" });

        expect(places[0]).toEqual({
            id: "ChIJ-avalon",
            name: "Avalon Mall",
            address: "48 Kenmount Rd",
            location: mall,
            types: ["shopping_mall"],
            description: null,
            accessibleParking: true,
        });
        expect(places[1]).toMatchObject({ address: null, accessibleParking: null });
        expect(await maps.searchPlaces({ text: "Eiffel Tower" })).toEqual([]);
    });
});

describe("google computeRoute", () => {
    it("asks for the cheapest kind of route, with the last stop as the destination", async () => {
        const { maps, sent } = googleAnswering([{ body: { routes: [route] } }]);
        await maps.computeRoute(trip);

        const { url, body } = sent();
        expect(url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
        expect(body.routingPreference).toBe("TRAFFIC_UNAWARE");
        expect(body).not.toHaveProperty("optimizeWaypointOrder");
        expect(body.intermediates).toEqual([{ location: { latLng: { latitude: 47.563, longitude: -52.7085 } } }]);
        expect(body.destination).toEqual({ location: { latLng: { latitude: 47.5615, longitude: -52.7545 } } });
    });

    it("turns Google's route into our own, where a missing number means 0", async () => {
        const { maps } = googleAnswering([{ body: { routes: [route] } }, { body: { routes: [{ polyline: route.polyline }] } }]);
        expect(await maps.computeRoute(trip)).toEqual({ distanceM: 3200, durationS: 290, path: [downtown, gasStation, mall] });
        expect(await maps.computeRoute(trip)).toMatchObject({ distanceM: 0, durationS: 0 });
    });

    it("says when there is no route", async () => {
        const { maps } = googleAnswering([{ body: {} }]);
        await expect(maps.computeRoute(trip)).rejects.toMatchObject({ kind: "no_route" });
    });
});

describe("google failures", () => {
    it("retries once after a 5xx or a timeout", async () => {
        const recovers = googleAnswering([{ status: 503 }, { body: { places: [avalon] } }]);
        expect(await recovers.maps.searchPlaces({ text: "mall" })).toHaveLength(1);

        const stays = googleAnswering([timeout, timeout]);
        await expect(stays.maps.searchPlaces({ text: "mall" })).rejects.toMatchObject({ kind: "timeout" });
        expect(stays.fetch).toHaveBeenCalledTimes(2);
    });

    it("doesn't retry a 4xx, and logs Google's reason but never the token", async () => {
        const { maps, fetch } = googleAnswering([{ status: 400, body: { error: { message: "Invalid includedType" } } }]);
        await expect(maps.searchPlaces({ text: "mall" })).rejects.toMatchObject({ kind: "unavailable" });
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls.flat().join(" ")).toContain("400: Invalid includedType");
        expect(logged.mock.calls.flat().join(" ")).not.toContain("test-token");
    });

    it("refuses malformed answers", async () => {
        const { maps } = googleAnswering([
            { body: { places: [{ id: "x", displayName: { text: "No location" } }] } },
            { body: { routes: [{ ...route, duration: "ten minutes" }] } },
        ]);
        await expect(maps.searchPlaces({ text: "mall" })).rejects.toMatchObject({ kind: "bad_response" });
        await expect(maps.computeRoute(trip)).rejects.toMatchObject({ kind: "bad_response" });
    });
});

describe("daily call limit", () => {
    it("stops calling Google when it's used up, counting retries as calls", async () => {
        const { maps, fetch } = googleAnswering([{ body: {} }, { status: 503 }], 2);
        await maps.searchPlaces({ text: "mall" });
        await expect(maps.searchPlaces({ text: "mall" })).rejects.toMatchObject({ kind: "limit_reached" });
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("starts again on the next UTC day", () => {
        vi.useFakeTimers();
        const countCall = dailyCallLimit(1);
        vi.setSystemTime(new Date("2026-12-20T23:59:00Z"));
        countCall();
        expect(countCall).toThrow();
        vi.setSystemTime(new Date("2026-12-21T00:01:00Z"));
        expect(countCall).not.toThrow();
    });
});
