import pg from "pg";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { aiOff } from "../src/ai/model";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { createFakeMapsProvider } from "../src/maps/fake";

describe("app", () => {
    // These routes never query the database, and pg only connects on the first query.
    const app = createApp({ pool: new pg.Pool(), maps: createFakeMapsProvider(), model: aiOff });

    it("answers the health check with a request id", async () => {
        const res = await request(app).get("/api/health");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
        expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("returns 404 in the standard error shape", async () => {
        const res = await request(app).get("/nope");
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: "No route for GET /nope" } });
    });

    it("rejects malformed JSON with 400", async () => {
        const res = await request(app).post("/api/health").set("Content-Type", "application/json").send("{bad");
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("INVALID_JSON");
    });

    it("rejects bodies over 10 kB with 413", async () => {
        const res = await request(app).post("/api/health").send({ text: "x".repeat(11_000) });
        expect(res.status).toBe(413);
        expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });
});

describe("rate limit", () => {
    it("returns 429 after 100 requests a minute from one IP", async () => {
        // A fresh app, so the other tests' requests don't count.
        const app = createApp({ pool: new pg.Pool(), maps: createFakeMapsProvider(), model: aiOff });
        for (let i = 0; i < 100; i++) {
            expect((await request(app).get("/api/health")).status).toBe(200);
        }

        const res = await request(app).get("/api/health");

        expect(res.status).toBe(429);
        expect(res.body.error.code).toBe("RATE_LIMITED");
        expect(res.headers["ratelimit-policy"]).toBeDefined();
    });
});

describe("config", () => {
    const DATABASE_URL = "postgres://hariat_app:pw@127.0.0.1:5432/hariat";

    it("uses defaults for the optional settings", () => {
        expect(loadConfig({ DATABASE_URL })).toEqual({
            NODE_ENV: "development",
            PORT: 3000,
            DATABASE_URL,
            MAPS_PROVIDER: "fake",
            AI_PROVIDER: "off",
            GOOGLE_MAPS_DAILY_LIMIT: 150,
        });
    });

    it("requires GOOGLE_CLOUD_PROJECT for Google maps and for Gemini", () => {
        expect(() => loadConfig({ DATABASE_URL, MAPS_PROVIDER: "google" })).toThrow(/GOOGLE_CLOUD_PROJECT/);
        expect(() => loadConfig({ DATABASE_URL, AI_PROVIDER: "gemini" })).toThrow(/GOOGLE_CLOUD_PROJECT/);
        expect(loadConfig({ DATABASE_URL, MAPS_PROVIDER: "google", GOOGLE_CLOUD_PROJECT: "my-project" }).MAPS_PROVIDER).toBe("google");
    });

    it("requires DATABASE_URL", () => {
        expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    });

    it("fails fast on a bad value", () => {
        expect(() => loadConfig({ PORT: "not-a-port", DATABASE_URL })).toThrow(/PORT/);
    });
});
