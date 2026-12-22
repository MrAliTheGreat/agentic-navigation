import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { aiOff } from "../src/ai/model";
import { createApp } from "../src/app";
import { withTransaction } from "../src/db/database";
import { findSession } from "../src/db/sessions";
import { createTrip } from "../src/db/trips";
import { createFakeMapsProvider } from "../src/maps/fake";
import { createTestPool, newCookie } from "./helpers";

const pool = createTestPool();

const trip = {
    originLabel: "Current location",
    deadline: "2026-12-20T16:30:00-03:30",
    distanceM: 4200,
    durationS: 540,
    stops: [
        { id: "fake-harbour-fuel", name: "Harbourside Fuel", address: "12 Harbour Dr", location: { lat: 47.563, lng: -52.7085 }, minutes: 5 },
        { id: "fake-avalon-mall", name: "Avalon Mall", address: "48 Kenmount Rd", location: { lat: 47.5615, lng: -52.7545 }, minutes: 0 },
    ],
};

// Every test starts with two users who have no trips yet.
let app: ReturnType<typeof createApp>;
let alice: string;
let bob: string;
beforeEach(async () => {
    app = createApp({ pool, maps: createFakeMapsProvider(), model: aiOff });
    alice = await newCookie(app);
    bob = await newCookie(app);
});

afterAll(async () => {
    await pool.query("DELETE FROM users");
    await pool.end();
});

const get = (cookie: string, path: string) => request(app).get(`/api${path}`).set("Cookie", cookie);
const remove = (cookie: string, path: string) => request(app).delete(`/api${path}`).set("Cookie", cookie);
const save = (cookie: string, body: object = trip, key: string = randomUUID()) =>
    request(app).post("/api/trips").send(body).set("Cookie", cookie).set("Idempotency-Key", key);
const confirm = (cookie: string, tripId: string, key: string = randomUUID()) =>
    request(app).post(`/api/trips/${tripId}/confirm`).set("Cookie", cookie).set("Idempotency-Key", key);

async function historyOf(cookie: string): Promise<string[]> {
    const res = await get(cookie, "/trips");
    return res.body.trips.map((saved: { id: string }) => saved.id);
}

async function statusOf(tripId: string) {
    return (await pool.query("SELECT status FROM trips WHERE id = $1", [tripId])).rows[0].status;
}

describe("saving a trip", () => {
    it("keeps its stops in order", async () => {
        const res = await save(alice);

        expect(res.status).toBe(201);
        expect(res.body.trip).toMatchObject({ status: "confirmed", originLabel: "Current location", distanceM: 4200, durationS: 540 });
        expect(new Date(res.body.trip.deadline).toISOString()).toBe("2026-12-20T20:00:00.000Z");
        expect(res.body.trip.stops).toEqual(trip.stops);
    });

    it("rejects a trip without stops, a deadline without a UTC offset, and a missing key", async () => {
        const noStops = await save(alice, { ...trip, stops: [] });
        expect(noStops.status).toBe(400);
        expect(noStops.body.error.message).toContain("stops");

        expect((await save(alice, { ...trip, deadline: "2026-12-20T16:30:00" })).status).toBe(400);

        const noKey = await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        expect(noKey.status).toBe(400);
        expect(noKey.body.error.message).toContain("idempotency-key");
    });
});

describe("retrying with the same Idempotency-Key", () => {
    it("returns the same trip instead of saving another, also when the requests arrive at once", async () => {
        const key = randomUUID();
        const responses = await Promise.all([1, 2, 3, 4].map(() => save(alice, trip, key)));
        const late = await save(alice, trip, key);

        for (const res of responses) expect(res.body).toEqual(late.body);
        expect(await historyOf(alice)).toEqual([late.body.trip.id]);
    });

    it("keeps two users' keys apart", async () => {
        const key = randomUUID();
        const alices = await save(alice, trip, key);
        const bobs = await save(bob, trip, key);
        expect(bobs.status).toBe(201);
        expect(bobs.body.trip.id).not.toBe(alices.body.trip.id);
    });

    it("doesn't bring back a trip the user has deleted", async () => {
        const key = randomUUID();
        await save(alice, trip, key);
        await remove(alice, "/trips");

        expect((await save(alice, trip, key)).status).toBe(404);
        expect(await historyOf(alice)).toEqual([]);
    });
});

describe("history", () => {
    it("lists trips newest first, and shows one by id", async () => {
        const older = (await save(alice)).body.trip;
        const newer = (await save(alice)).body.trip;

        expect(await historyOf(alice)).toEqual([newer.id, older.id]);
        expect((await get(alice, `/trips/${older.id}`)).body.trip).toEqual(older);
        expect((await get(alice, "/trips/not-a-uuid")).status).toBe(400);
    });

    it("deletes one trip with its stops, or all of them, and never another user's", async () => {
        const first = (await save(alice)).body.trip.id;
        const second = (await save(alice)).body.trip.id;
        const bobs = (await save(bob)).body.trip.id;

        expect((await remove(alice, `/trips/${first}`)).status).toBe(204);
        expect(await historyOf(alice)).toEqual([second]);
        expect((await pool.query("SELECT 1 FROM trip_stops WHERE trip_id = $1", [first])).rowCount).toBe(0);

        expect((await remove(alice, "/trips")).status).toBe(204);
        expect(await historyOf(alice)).toEqual([]);
        expect(await historyOf(bob)).toEqual([bobs]);
    });

    it("is private: another user can't see, delete or confirm a trip", async () => {
        const id = (await save(alice)).body.trip.id;
        expect(await historyOf(bob)).toEqual([]);
        expect((await get(bob, `/trips/${id}`)).status).toBe(404);
        expect((await remove(bob, `/trips/${id}`)).status).toBe(404);
        expect((await confirm(bob, id)).status).toBe(404);
        expect(await historyOf(alice)).toEqual([id]);
    });
});

describe("confirming a proposal", () => {
    // Proposals come from the AI planner, so these tests put them straight into the database.
    async function propose(cookie: string, replacesTripId: string | null = null) {
        const session = await findSession(pool, cookie.slice("sid=".length));
        const proposal = await withTransaction(pool, (client) => createTrip(client, session!.userId, trip, "proposed", replacesTripId));
        return proposal.id;
    }

    it("adds it to the history, once", async () => {
        const id = await propose(alice);
        expect(await historyOf(alice)).toEqual([]);

        const key = randomUUID();
        const first = await confirm(alice, id, key);
        const retry = await confirm(alice, id, key);

        expect(first.status).toBe(200);
        expect(first.body.trip.status).toBe("confirmed");
        expect(retry.body).toEqual(first.body);
        expect(await historyOf(alice)).toEqual([id]);
    });

    it("marks the trip it changes as replaced, and survives that trip's deletion", async () => {
        const original = (await save(alice)).body.trip.id;
        const change = await propose(alice, original);

        const res = await confirm(alice, change);
        expect(res.body.trip.replacesTripId).toBe(original);
        expect(await statusOf(original)).toBe("replaced");

        await remove(alice, `/trips/${original}`);
        expect(await historyOf(alice)).toEqual([change]);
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

    it("rejects a trip that is already confirmed, and an expired proposal", async () => {
        const saved = (await save(alice)).body.trip.id;
        const expired = await propose(alice);
        await pool.query("UPDATE trips SET expires_at = now() - interval '1 minute' WHERE id = $1", [expired]);

        for (const id of [saved, expired]) {
            const res = await confirm(alice, id);
            expect(res.status).toBe(409);
            expect(res.body.error.code).toBe("TRIP_NOT_PROPOSED");
        }
    });
});
