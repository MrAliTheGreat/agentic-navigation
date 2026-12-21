import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aiOff } from "../src/ai/model";
import { createApp } from "../src/app";
import { createPool } from "../src/db/pool";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import { testDatabaseUrl } from "./helpers/db";

const pool = createPool(testDatabaseUrl("TEST_DATABASE_URL"));
const appWith = (faults: FakeFaults = {}) => createApp({ pool, maps: createFakeMapsProvider(faults), model: aiOff });
const app = appWith();
let cookie: string;

const downtown = { lat: 47.5615, lng: -52.712 };
const avalonMall = { lat: 47.5615, lng: -52.7545 };

beforeAll(async () => {
    const res = await request(app).post("/api/session");
    cookie = res.get("Set-Cookie")![0].split(";")[0];
});

afterAll(async () => {
    await pool.query("DELETE FROM users");
    await pool.end();
});

describe("GET /api/places/search", () => {
    it("returns matching places, labelled as simulated", async () => {
        const res = await request(app).get("/api/places/search").query({ text: "the mall" }).set("Cookie", cookie);
        expect(res.status).toBe(200);
        expect(res.body.places).toHaveLength(3);
        expect(res.body.simulated).toBe(true);
    });

    it("rejects a missing text with 400 naming the field", async () => {
        const res = await request(app).get("/api/places/search").set("Cookie", cookie);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("INVALID_REQUEST");
        expect(res.body.error.message).toContain("text");
    });
});

describe("POST /api/routes", () => {
    it("returns a route with distance and duration", async () => {
        const res = await request(app).post("/api/routes").send({ origin: downtown, stops: [avalonMall] }).set("Cookie", cookie);
        expect(res.status).toBe(200);
        expect(res.body.route.distanceM).toBeGreaterThan(0);
        expect(res.body.route.durationS).toBeGreaterThan(0);
    });

    it("rejects an impossible latitude with 400 naming the field", async () => {
        const res = await request(app)
            .post("/api/routes")
            .send({ origin: { lat: 200, lng: 0 }, stops: [avalonMall] })
            .set("Cookie", cookie);
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("origin.lat");
    });

    it("rejects more than 11 stops", async () => {
        const stops = Array.from({ length: 12 }, () => downtown);
        const res = await request(app)
            .post("/api/routes")
            .send({ origin: downtown, stops })
            .set("Cookie", cookie);
        expect(res.status).toBe(400);
    });
});

describe("maps failures", () => {
    it.each([
        ["unavailable", 502, "MAPS_UNAVAILABLE"],
        ["timeout", 502, "MAPS_TIMEOUT"],
        ["bad_response", 502, "MAPS_BAD_RESPONSE"],
        ["no_route", 422, "MAPS_NO_ROUTE"],
    ] as const)("turns %s into %i with a message for the user", async (kind, status, code) => {
        const broken = appWith({ computeRoute: { kind, times: 1 } });
        const res = await request(broken).post("/api/routes").send({ origin: downtown, stops: [avalonMall] }).set("Cookie", cookie);
        expect(res.status).toBe(status);
        expect(res.body.error.code).toBe(code);
        expect(res.body.error.message).toMatch(/^[A-Z].*\.$/);
    });
});
