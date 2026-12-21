import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createPool, withTransaction } from "../src/db/pool";
import { findSession } from "../src/db/sessions";
import { createTrip } from "../src/db/trips";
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

describe("POST /api/trips/:id/confirm", () => {
    // Proposals come from the AI planner (step 8), so these tests put them straight into the database.
    async function propose(cookie: string, replacesTripId: string | null = null) {
        const session = await findSession(pool, cookie.slice("sid=".length));
        const stops = trip.stops.map((stop) => ({ category: null, dwellMin: 0, ...stop }));
        return withTransaction(pool, (client) => createTrip(client, session!.userId, { ...trip, stops }, "proposed", replacesTripId));
    }

    function confirm(cookie: string, tripId: string, key: string = randomUUID()) {
        return request(app).post(`/api/trips/${tripId}/confirm`).set("Cookie", cookie).set("Idempotency-Key", key);
    }

    async function statusOf(tripId: string) {
        return (await pool.query("SELECT status FROM trips WHERE id = $1", [tripId])).rows[0].status;
    }

    it("confirms a proposal, which then shows up in history", async () => {
        const cookie = await newCookie();
        const id = await propose(cookie);
        expect((await request(app).get("/api/trips").set("Cookie", cookie)).body.trips).toEqual([]);

        const res = await confirm(cookie, id);

        expect(res.status).toBe(200);
        expect(res.body.trip.status).toBe("confirmed");
        expect((await request(app).get("/api/trips").set("Cookie", cookie)).body.trips).toHaveLength(1);
    });

    it("gives a retry with the same key the same answer", async () => {
        const id = await propose(alice);
        const key = randomUUID();
        const first = await confirm(alice, id, key);
        const retry = await confirm(alice, id, key);
        expect(retry.status).toBe(200);
        expect(retry.body).toEqual(first.body);
    });

    it("marks the trip it changes as replaced", async () => {
        const original = (await save(alice)).body.trip.id;
        const res = await confirm(alice, await propose(alice, original));
        expect(res.body.trip.replacesTripId).toBe(original);
        expect(await statusOf(original)).toBe("replaced");
    });

    it("lets only one of two competing changes win, and leaves the other a proposal", async () => {
        const original = (await save(alice)).body.trip.id;
        const proposals = [await propose(alice, original), await propose(alice, original)];

        const responses = await Promise.all(proposals.map((id) => confirm(alice, id)));

        expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
        const loser = responses.findIndex((res) => res.status === 409);
        expect(responses[loser].body.error.code).toBe("TRIP_CHANGED");
        expect(await statusOf(proposals[loser])).toBe("proposed");
    });

    it("rejects a trip that is already confirmed, and an expired proposal, with 409", async () => {
        const saved = (await save(alice)).body.trip.id;
        const expired = await propose(alice);
        await pool.query("UPDATE trips SET expires_at = now() - interval '1 minute' WHERE id = $1", [expired]);

        for (const id of [saved, expired]) {
            const res = await confirm(alice, id);
            expect(res.status).toBe(409);
            expect(res.body.error.code).toBe("TRIP_NOT_PROPOSED");
        }
    });

    it("can't confirm another user's proposal", async () => {
        const id = await propose(alice);
        expect((await confirm(bob, id)).status).toBe(404);
        expect(await statusOf(id)).toBe("proposed");
    });
});
