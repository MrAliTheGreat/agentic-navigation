import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createPool } from "../src/db/pool";
import { createFakeMapsProvider } from "../src/maps/fake";
import { testDatabaseUrl } from "./helpers/db";

const pool = createPool(testDatabaseUrl("TEST_DATABASE_URL"));
const app = createApp({ pool, maps: createFakeMapsProvider() });
let alice: string;
let bob: string;

async function newCookie() {
    const res = await request(app).post("/api/session");
    return res.get("Set-Cookie")![0].split(";")[0];
}

const trip = {
    originLabel: "Current location",
    deadline: "2026-12-20T16:30:00-03:30",
    distanceM: 4200,
    durationS: 540,
    stops: [
        { providerPlaceId: "fake-harbour-fuel", name: "Harbourside Fuel", address: "12 Harbour Dr", lat: 47.563, lng: -52.7085, category: "gas_station", dwellMin: 5 },
        { providerPlaceId: "fake-avalon-mall", name: "Avalon Mall", address: "48 Kenmount Rd", lat: 47.5615, lng: -52.7545 },
    ],
};

// Each save gets its own key unless the test sets one.
function save(cookie: string, body: object = trip, key: string = randomUUID()) {
    return request(app).post("/api/trips").send(body).set("Cookie", cookie).set("Idempotency-Key", key);
}

beforeAll(async () => {
    alice = await newCookie();
    bob = await newCookie();
});

afterAll(async () => {
    await pool.query("DELETE FROM users");
    await pool.end();
});

describe("POST /api/trips", () => {
    it("saves a confirmed trip with its stops in order", async () => {
        const res = await save(alice);

        expect(res.status).toBe(201);
        expect(res.body.trip).toMatchObject({ status: "confirmed", originLabel: "Current location", distanceM: 4200, durationS: 540 });
        expect(new Date(res.body.trip.deadline).toISOString()).toBe("2026-12-20T20:00:00.000Z");
        expect(res.body.trip.stops.map((stop: any) => [stop.position, stop.name, stop.dwellMin])).toEqual([
            [0, "Harbourside Fuel", 5],
            [1, "Avalon Mall", 0],
        ]);
    });

    it("rejects a trip without stops with 400", async () => {
        const res = await save(alice, { ...trip, stops: [] });
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("stops");
    });

    it("rejects a deadline without a UTC offset", async () => {
        const res = await save(alice, { ...trip, deadline: "2026-12-20T16:30:00" });
        expect(res.status).toBe(400);
    });
});

describe("GET /api/trips", () => {
    it("lists the user's trips, newest first", async () => {
        const older = await save(alice);
        const newer = await save(alice);

        const res = await request(app).get("/api/trips").set("Cookie", alice);

        expect(res.status).toBe(200);
        const ids = res.body.trips.map((saved: any) => saved.id);
        expect(ids.indexOf(newer.body.trip.id)).toBeLessThan(ids.indexOf(older.body.trip.id));
    });

    it("returns one trip by id", async () => {
        const saved = await save(alice);
        const res = await request(app).get(`/api/trips/${saved.body.trip.id}`).set("Cookie", alice);
        expect(res.status).toBe(200);
        expect(res.body.trip.stops).toHaveLength(2);
    });

    it("never shows one user's trips to another", async () => {
        const saved = await save(alice);

        const one = await request(app).get(`/api/trips/${saved.body.trip.id}`).set("Cookie", bob);
        const all = await request(app).get("/api/trips").set("Cookie", bob);

        expect(one.status).toBe(404);
        expect(all.body.trips).toEqual([]);
    });

    it("returns 404 for an id that isn't a uuid", async () => {
        const res = await request(app).get("/api/trips/not-a-uuid").set("Cookie", alice);
        expect(res.status).toBe(404);
    });
});

describe("DELETE /api/trips", () => {
    it("deletes one trip and its stops, and keeps the others", async () => {
        const first = await save(alice);
        const second = await save(alice);

        const res = await request(app).delete(`/api/trips/${first.body.trip.id}`).set("Cookie", alice);

        expect(res.status).toBe(204);
        expect((await request(app).get(`/api/trips/${first.body.trip.id}`).set("Cookie", alice)).status).toBe(404);
        expect((await request(app).get(`/api/trips/${second.body.trip.id}`).set("Cookie", alice)).status).toBe(200);
        const stops = await pool.query("SELECT 1 FROM trip_stops WHERE trip_id = $1", [first.body.trip.id]);
        expect(stops.rowCount).toBe(0);
    });

    it("can't delete another user's trip", async () => {
        const saved = await save(alice);

        const res = await request(app).delete(`/api/trips/${saved.body.trip.id}`).set("Cookie", bob);

        expect(res.status).toBe(404);
        expect((await request(app).get(`/api/trips/${saved.body.trip.id}`).set("Cookie", alice)).status).toBe(200);
    });

    it("deletes all of one user's history and nobody else's", async () => {
        await save(alice);
        const bobs = await save(bob);

        const res = await request(app).delete("/api/trips").set("Cookie", alice);

        expect(res.status).toBe(204);
        expect((await request(app).get("/api/trips").set("Cookie", alice)).body.trips).toEqual([]);
        const bobsList = await request(app).get("/api/trips").set("Cookie", bob);
        expect(bobsList.body.trips.map((saved: any) => saved.id)).toContain(bobs.body.trip.id);
    });
});

describe("Idempotency-Key", () => {
    async function tripCount(cookie: string) {
        return (await request(app).get("/api/trips").set("Cookie", cookie)).body.trips.length;
    }

    it("is required", async () => {
        const res = await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("idempotency-key");
    });

    it("answers a retry with the same trip instead of saving another", async () => {
        const cookie = await newCookie();
        const key = randomUUID();

        const first = await save(cookie, trip, key);
        const retry = await save(cookie, trip, key);

        expect(retry.status).toBe(201);
        expect(retry.body).toEqual(first.body);
        expect(await tripCount(cookie)).toBe(1);
    });

    it("saves once when the same request arrives several times at once", async () => {
        const cookie = await newCookie();
        const key = randomUUID();

        const responses = await Promise.all([1, 2, 3, 4].map(() => save(cookie, trip, key)));

        expect(new Set(responses.map((res) => res.body.trip.id)).size).toBe(1);
        expect(await tripCount(cookie)).toBe(1);
    });

    it("rejects the same key with a different body with 422", async () => {
        const key = randomUUID();
        await save(alice, trip, key);
        const res = await save(alice, { ...trip, distanceM: 9999 }, key);
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    });

    it("keeps two users' keys apart", async () => {
        const key = randomUUID();
        const alices = await save(alice, trip, key);
        const bobs = await save(bob, trip, key);
        expect(bobs.status).toBe(201);
        expect(bobs.body.trip.id).not.toBe(alices.body.trip.id);
    });

    it("doesn't bring back a deleted trip on a late retry", async () => {
        const cookie = await newCookie();
        const key = randomUUID();
        await save(cookie, trip, key);
        await request(app).delete("/api/trips").set("Cookie", cookie);

        const retry = await save(cookie, trip, key);

        expect(retry.status).toBe(404);
        expect(await tripCount(cookie)).toBe(0);
    });
});
