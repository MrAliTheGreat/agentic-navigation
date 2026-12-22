import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { aiOff } from "../src/ai/model";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { hashToken } from "../src/db/sessions";
import { createFakeMapsProvider } from "../src/maps/fake";
import { createTestPool, newCookie } from "./helpers";

const pool = createTestPool();
const newApp = () => createApp({ pool, maps: createFakeMapsProvider(), model: aiOff });
const app = newApp();

afterAll(async () => {
    await pool.query("DELETE FROM users");
    await pool.end();
});

describe("app", () => {
    it("answers the health check with a request id", async () => {
        const res = await request(app).get("/api/health");
        expect(res.status).toBe(200);
        expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("answers every error in the same shape", async () => {
        const missing = await request(app).get("/nope");
        expect(missing.status).toBe(404);
        expect(missing.body).toEqual({ error: { code: "NOT_FOUND", message: "No route for GET /nope" } });

        const malformed = await request(app).post("/api/health").set("Content-Type", "application/json").send("{bad");
        expect(malformed.status).toBe(400);
        expect(malformed.body.error.code).toBe("INVALID_JSON");

        const tooLarge = await request(app).post("/api/health").send({ text: "x".repeat(11_000) });
        expect(tooLarge.status).toBe(413);
        expect(tooLarge.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("returns 429 after 100 requests a minute from one IP", async () => {
        // A fresh app, so the other tests' requests don't count.
        const app = newApp();
        for (let i = 0; i < 100; i++) expect((await request(app).get("/api/health")).status).toBe(200);
        const res = await request(app).get("/api/health");
        expect(res.status).toBe(429);
        expect(res.body.error.code).toBe("RATE_LIMITED");
    });
});

describe("sessions", () => {
    const signIn = (cookie: string) => request(app).post("/api/session").set("Cookie", cookie);
    // This route doesn't exist, so a request that gets past requireUser ends in a 404.
    const visit = (cookie: string) => request(app).get("/api/not-a-route").set("Cookie", cookie);

    async function expiredCookie() {
        const cookie = await newCookie(app);
        const token = cookie.slice("sid=".length);
        await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1", [hashToken(token)]);
        return cookie;
    }

    it("start with a locked-down cookie, of which only a hash is stored", async () => {
        const res = await request(app).post("/api/session");
        const header = res.get("Set-Cookie")![0];
        expect(res.status).toBe(201);
        // 32 random bytes in base64url are 43 characters.
        expect(header).toMatch(/^sid=[\w-]{43};/);
        expect(header).toContain("HttpOnly");
        expect(header).toContain("SameSite=Strict");

        const token = header.slice("sid=".length, header.indexOf(";"));
        const stored = async (value: Buffer) => (await pool.query("SELECT 1 FROM sessions WHERE token_hash = $1", [value])).rowCount;
        expect(await stored(hashToken(token))).toBe(1);
        expect(await stored(Buffer.from(token))).toBe(0);
    });

    it("are reused while they're valid, and replaced when they're unknown or expired", async () => {
        const cookie = await newCookie(app);
        const reused = await signIn(cookie);
        expect(reused.status).toBe(200);
        expect(reused.get("Set-Cookie")![0]).toContain(cookie);

        expect((await signIn("sid=made-up")).status).toBe(201);
        expect((await signIn(await expiredCookie())).status).toBe(201);
    });

    it("are required for every other route", async () => {
        const missing = await request(app).get("/api/not-a-route");
        expect(missing.status).toBe(401);
        expect(missing.body.error.code).toBe("UNAUTHENTICATED");
        expect((await visit("sid=made-up")).status).toBe(401);
        expect((await visit(await expiredCookie())).status).toBe(401);
        expect((await visit(await newCookie(app))).status).toBe(404);
    });
});

describe("config", () => {
    const DATABASE_URL = "postgres://hariat_app:pw@127.0.0.1:5432/hariat";

    it("uses fake maps and no AI unless told otherwise", () => {
        expect(loadConfig({ DATABASE_URL })).toEqual({
            NODE_ENV: "development",
            PORT: 3000,
            DATABASE_URL,
            MAPS_PROVIDER: "fake",
            AI_PROVIDER: "off",
            GOOGLE_MAPS_DAILY_LIMIT: 150,
        });
    });

    it("names the setting that is missing or wrong", () => {
        expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
        expect(() => loadConfig({ DATABASE_URL, PORT: "not-a-port" })).toThrow(/PORT/);
        expect(() => loadConfig({ DATABASE_URL, MAPS_PROVIDER: "google" })).toThrow(/GOOGLE_CLOUD_PROJECT/);
        expect(() => loadConfig({ DATABASE_URL, AI_PROVIDER: "gemini" })).toThrow(/GOOGLE_CLOUD_PROJECT/);
    });
});
