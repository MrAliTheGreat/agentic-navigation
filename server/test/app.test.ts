import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";

describe("app", () => {
    const app = createApp();

    it("answers the health check with a request id", async () => {
        const res = await request(app).get("/api/health");
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: "ok" });
        expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("returns 404 in the standard error shape", async () => {
        const res = await request(app).get("/api/nope");
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: { code: "NOT_FOUND", message: "No route for GET /api/nope" } });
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

describe("config", () => {
    it("uses defaults when nothing is set", () => {
        expect(loadConfig({})).toEqual({ NODE_ENV: "development", PORT: 3000 });
    });

    it("fails fast on a bad value", () => {
        expect(() => loadConfig({ PORT: "not-a-port" })).toThrow(/PORT/);
    });
});
