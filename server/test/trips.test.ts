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
        const res = await request(app).post("/api/trips").send(trip).set("Cookie", alice);

        expect(res.status).toBe(201);
        expect(res.body.trip).toMatchObject({ status: "confirmed", originLabel: "Current location", distanceM: 4200, durationS: 540 });
        expect(new Date(res.body.trip.deadline).toISOString()).toBe("2026-12-20T20:00:00.000Z");
        expect(res.body.trip.stops.map((stop: any) => [stop.position, stop.name, stop.dwellMin])).toEqual([
            [0, "Harbourside Fuel", 5],
            [1, "Avalon Mall", 0],
        ]);
    });

    it("rejects a trip without stops with 400", async () => {
        const res = await request(app).post("/api/trips").send({ ...trip, stops: [] }).set("Cookie", alice);
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("stops");
    });

    it("rejects a deadline without a UTC offset", async () => {
        const res = await request(app).post("/api/trips").send({ ...trip, deadline: "2026-12-20T16:30:00" }).set("Cookie", alice);
        expect(res.status).toBe(400);
    });
});

describe("GET /api/trips", () => {
    it("lists the user's trips, newest first", async () => {
        const older = await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        const newer = await request(app).post("/api/trips").send(trip).set("Cookie", alice);

        const res = await request(app).get("/api/trips").set("Cookie", alice);

        expect(res.status).toBe(200);
        const ids = res.body.trips.map((saved: any) => saved.id);
        expect(ids.indexOf(newer.body.trip.id)).toBeLessThan(ids.indexOf(older.body.trip.id));
    });

    it("returns one trip by id", async () => {
        const saved = await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        const res = await request(app).get(`/api/trips/${saved.body.trip.id}`).set("Cookie", alice);
        expect(res.status).toBe(200);
        expect(res.body.trip.stops).toHaveLength(2);
    });

    it("never shows one user's trips to another", async () => {
        const saved = await request(app).post("/api/trips").send(trip).set("Cookie", alice);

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
        const first = await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        const second = await request(app).post("/api/trips").send(trip).set("Cookie", alice);

        const res = await request(app).delete(`/api/trips/${first.body.trip.id}`).set("Cookie", alice);

        expect(res.status).toBe(204);
        expect((await request(app).get(`/api/trips/${first.body.trip.id}`).set("Cookie", alice)).status).toBe(404);
        expect((await request(app).get(`/api/trips/${second.body.trip.id}`).set("Cookie", alice)).status).toBe(200);
        const stops = await pool.query("SELECT 1 FROM trip_stops WHERE trip_id = $1", [first.body.trip.id]);
        expect(stops.rowCount).toBe(0);
    });

    it("can't delete another user's trip", async () => {
        const saved = await request(app).post("/api/trips").send(trip).set("Cookie", alice);

        const res = await request(app).delete(`/api/trips/${saved.body.trip.id}`).set("Cookie", bob);

        expect(res.status).toBe(404);
        expect((await request(app).get(`/api/trips/${saved.body.trip.id}`).set("Cookie", alice)).status).toBe(200);
    });

    it("deletes all of one user's history and nobody else's", async () => {
        await request(app).post("/api/trips").send(trip).set("Cookie", alice);
        const bobs = await request(app).post("/api/trips").send(trip).set("Cookie", bob);

        const res = await request(app).delete("/api/trips").set("Cookie", alice);

        expect(res.status).toBe(204);
        expect((await request(app).get("/api/trips").set("Cookie", alice)).body.trips).toEqual([]);
        const bobsList = await request(app).get("/api/trips").set("Cookie", bob);
        expect(bobsList.body.trips.map((saved: any) => saved.id)).toContain(bobs.body.trip.id);
    });
});
