import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createPool } from "../src/db/pool";
import { checkedMapsProvider } from "../src/maps/checked";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import { MapsError, type MapsProvider } from "../src/maps/provider";
import { testDatabaseUrl } from "./helpers/db";

const pool = createPool(testDatabaseUrl("TEST_DATABASE_URL"));
const appWith = (faults: FakeFaults = {}) => createApp({ pool, maps: checkedMapsProvider(createFakeMapsProvider(faults)) });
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

    it("rejects lat without lng", async () => {
        const res = await request(app).get("/api/places/search").query({ text: "cafe", lat: 47.5 }).set("Cookie", cookie);
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("lat and lng must be given together");
    });
});

describe("POST /api/routes", () => {
    it("returns a route with distance and duration", async () => {
        const res = await request(app).post("/api/routes").send({ origin: downtown, destination: avalonMall }).set("Cookie", cookie);
        expect(res.status).toBe(200);
        expect(res.body.route.distanceM).toBeGreaterThan(0);
        expect(res.body.route.durationS).toBeGreaterThan(0);
    });

    it("rejects an impossible latitude with 400 naming the field", async () => {
        const res = await request(app)
            .post("/api/routes")
            .send({ origin: { lat: 200, lng: 0 }, destination: avalonMall })
            .set("Cookie", cookie);
        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain("origin.lat");
    });

    it("rejects more than 10 stops", async () => {
        const intermediates = Array.from({ length: 11 }, () => downtown);
        const res = await request(app)
            .post("/api/routes")
            .send({ origin: downtown, destination: avalonMall, intermediates })
            .set("Cookie", cookie);
        expect(res.status).toBe(400);
    });
});

describe("maps failures", () => {
    it("turns a provider outage into 502", async () => {
        const broken = appWith({ searchPlaces: { kind: "error", calls: "all" } });
        const res = await request(broken).get("/api/places/search").query({ text: "cafe" }).set("Cookie", cookie);
        expect(res.status).toBe(502);
        expect(res.body.error.code).toBe("MAPS_UNAVAILABLE");
    });

    it("turns malformed provider data into 502", async () => {
        const broken = appWith({ computeRoute: { kind: "malformed", calls: "all" } });
        const res = await request(broken).post("/api/routes").send({ origin: downtown, destination: avalonMall }).set("Cookie", cookie);
        expect(res.status).toBe(502);
    });

    it("turns a provider timeout into 504", async () => {
        const broken = appWith({ computeRoute: { kind: "timeout", calls: "all" } });
        const res = await request(broken).post("/api/routes").send({ origin: downtown, destination: avalonMall }).set("Cookie", cookie);
        expect(res.status).toBe(504);
        expect(res.body.error.code).toBe("MAPS_TIMEOUT");
    });
});

describe("no route", () => {
    it("turns a missing route into 422", async () => {
        const noRoute: MapsProvider = {
            ...createFakeMapsProvider(),
            computeRoute: async () => {
                throw new MapsError("no_route", "No driving route connects these places.");
            },
        };
        const res = await request(createApp({ pool, maps: noRoute }))
            .post("/api/routes")
            .send({ origin: downtown, destination: avalonMall })
            .set("Cookie", cookie);
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("NO_ROUTE");
    });
});
