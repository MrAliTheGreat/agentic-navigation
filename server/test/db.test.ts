import { afterAll, describe, expect, it } from "vitest";
import { purgeExpired } from "../src/db/database";
import { migrate } from "../src/db/migrate";
import { createTestPool, testDatabaseUrl } from "./helpers";

const pool = createTestPool();

afterAll(async () => {
    await pool.end();
});

describe("migrations", () => {
    it("do nothing when run again", async () => {
        expect(await migrate(testDatabaseUrl("TEST_DATABASE_OWNER_URL"))).toEqual([]);
    });
});

describe("the server's database role", () => {
    // 42501 is Postgres's "insufficient privilege" error code.
    it.each([
        ["create a table", "CREATE TABLE sneaky (id int)"],
        ["drop a table", "DROP TABLE users"],
        ["alter a table", "ALTER TABLE users ADD COLUMN sneaky int"],
        ["empty a table with TRUNCATE", "TRUNCATE users"],
    ])("cannot %s", async (_action, sql) => {
        await expect(pool.query(sql)).rejects.toMatchObject({ code: "42501" });
    });
});

describe("purgeExpired", () => {
    async function insert(sql: string, values: unknown[]): Promise<string> {
        const result = await pool.query(`${sql} RETURNING *`, values);
        return result.rows[0].id;
    }

    async function insertUser(sessionExpiresIn: string) {
        const userId = await insert("INSERT INTO users DEFAULT VALUES", []);
        await insert("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, sha256(gen_random_uuid()::text::bytea), now() + $2::interval)", [
            userId,
            sessionExpiresIn,
        ]);
        await insert("INSERT INTO preferences (user_id, key, value) VALUES ($1, 'avoid_tolls', 'true')", [userId]);
        return userId;
    }

    const insertTrip = (userId: string, expiresIn: string) =>
        insert(
            `INSERT INTO trips (user_id, status, origin_label, distance_m, duration_s, expires_at)
             VALUES ($1, 'confirmed', 'Current location', 1200, 300, now() + $2::interval)`,
            [userId, expiresIn],
        );

    const insertKey = (userId: string, key: string, age: string) =>
        insert("INSERT INTO idempotency_keys (user_id, key, created_at) VALUES ($1, $2, now() - $3::interval)", [userId, key, age]);

    const insertTrace = (age: string) =>
        insert(
            `INSERT INTO evaluation_events (source, conversation_id, prompt_version, model, latency_ms, outcome, created_at)
             VALUES ('live', gen_random_uuid(), 'planner.v1', 'purge-test', 120, 'proposal', now() - $1::interval)`,
            [age],
        );

    it("removes what has expired, and everything of a user whose sessions have", async () => {
        const active = await insertUser("1 day");
        const gone = await insertUser("-1 minute");
        const freshTrip = await insertTrip(active, "1 day");
        await insertTrip(active, "-1 minute");
        await insertTrip(gone, "1 day");
        await insertKey(active, "fresh", "1 hour");
        await insertKey(active, "old", "25 hours");
        const freshTrace = await insertTrace("1 day");
        await insertTrace("15 days");

        await purgeExpired(pool);

        const users = [[active, gone]];
        expect((await pool.query("SELECT id FROM users WHERE id = ANY($1)", users)).rows).toEqual([{ id: active }]);
        expect((await pool.query("SELECT id FROM trips WHERE user_id = ANY($1)", users)).rows).toEqual([{ id: freshTrip }]);
        expect((await pool.query("SELECT user_id FROM preferences WHERE user_id = ANY($1)", users)).rows).toEqual([{ user_id: active }]);
        expect((await pool.query("SELECT key FROM idempotency_keys WHERE user_id = ANY($1)", users)).rows).toEqual([{ key: "fresh" }]);
        expect((await pool.query("SELECT id FROM evaluation_events WHERE model = 'purge-test'")).rows).toEqual([{ id: freshTrace }]);

        await pool.query("DELETE FROM users WHERE id = $1", [active]);
        await pool.query("DELETE FROM evaluation_events WHERE id = $1", [freshTrace]);
    });
});
