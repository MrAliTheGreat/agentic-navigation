import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { createPool } from "../src/db/pool";
import { hashToken } from "../src/db/sessions";
import { testDatabaseUrl } from "./helpers/db";

const pool = createPool(testDatabaseUrl("TEST_DATABASE_URL"));
const app = createApp({ pool });

afterAll(async () => {
    await pool.query("DELETE FROM users");
    await pool.end();
});

// The full Set-Cookie header, and just the "sid=..." part a browser sends back.
async function newSession() {
    const res = await request(app).post("/api/session");
    const header = res.get("Set-Cookie")?.[0] ?? "";
    return { res, header, cookie: header.split(";")[0] };
}

describe("POST /api/session", () => {
    it("creates a session with a locked-down cookie", async () => {
        const { res, header } = await newSession();
        expect(res.status).toBe(201);
        // 32 random bytes in base64url are 43 characters.
        expect(header).toMatch(/^sid=[\w-]{43};/);
        expect(header).toContain("HttpOnly");
        expect(header).toContain("SameSite=Strict");
    });

    it("reuses the session when the cookie is sent back", async () => {
        const { cookie } = await newSession();

        const res = await request(app).post("/api/session").set("Cookie", cookie);

        expect(res.status).toBe(200);
        expect(res.get("Set-Cookie")?.[0].split(";")[0]).toBe(cookie);
    });

    it("stores only a hash of the token", async () => {
        const { cookie } = await newSession();
        const token = cookie.slice("sid=".length);

        const hashed = await pool.query("SELECT 1 FROM sessions WHERE token_hash = $1", [hashToken(token)]);
        const plain = await pool.query("SELECT 1 FROM sessions WHERE token_hash = $1", [Buffer.from(token)]);
        expect(hashed.rowCount).toBe(1);
        expect(plain.rowCount).toBe(0);
    });

    it("starts a new session for an unknown cookie", async () => {
        const res = await request(app).post("/api/session").set("Cookie", "sid=made-up");
        expect(res.status).toBe(201);
    });

    it("starts a new session when the old one has expired", async () => {
        const { cookie } = await newSession();
        const token = cookie.slice("sid=".length);
        await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE token_hash = $1", [
            hashToken(token),
        ]);

        const res = await request(app).post("/api/session").set("Cookie", cookie);

        expect(res.status).toBe(201);
        expect(res.get("Set-Cookie")?.[0].split(";")[0]).not.toBe(cookie);
    });
});
