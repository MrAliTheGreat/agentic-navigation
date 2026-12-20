import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadDotEnv } from "../src/config";
import { migrate } from "../src/db/migrate";
import { createPool } from "../src/db/pool";
import { purgeExpired } from "../src/db/purge";

loadDotEnv();

// Tests may delete data, so they refuse any database whose name doesn't end in _test.
function testDatabaseUrl(name: string) {
    const url = process.env[name];
    if (!url) throw new Error(`${name} is not set. Add it to .env.`);
    if (!new URL(url).pathname.endsWith("_test")) {
        throw new Error(`${name} must point to a database whose name ends in _test`);
    }
    return url;
}

const ownerUrl = testDatabaseUrl("TEST_DATABASE_OWNER_URL");
const appUrl = testDatabaseUrl("TEST_DATABASE_URL");
let app: Pool;

beforeAll(async () => {
    await migrate(ownerUrl);
    app = createPool(appUrl);
});

afterAll(async () => {
    await app.end();
});

describe("migrations", () => {
    it("does nothing when run again", async () => {
        expect(await migrate(ownerUrl)).toEqual([]);
    });
});

describe("app role", () => {
    it("can read and write rows", async () => {
        const inserted = await app.query("INSERT INTO users DEFAULT VALUES RETURNING id");
        const id = inserted.rows[0].id;

        const found = await app.query("SELECT id FROM users WHERE id = $1", [id]);
        expect(found.rows).toEqual([{ id }]);

        await app.query("DELETE FROM users WHERE id = $1", [id]);
    });

    // 42501 is Postgres's "insufficient privilege" error code.
    it.each([
        ["create a table", "CREATE TABLE sneaky (id int)"],
        ["drop a table", "DROP TABLE users"],
        ["alter a table", "ALTER TABLE users ADD COLUMN sneaky int"],
        ["empty a table with TRUNCATE", "TRUNCATE users"],
    ])("cannot %s", async (_action, sql) => {
        await expect(app.query(sql)).rejects.toMatchObject({ code: "42501" });
    });
});

describe("trips", () => {
    let userId: string;

    beforeEach(async () => {
        const result = await app.query("INSERT INTO users DEFAULT VALUES RETURNING id");
        userId = result.rows[0].id;
    });

    // Deleting the user cleans up every trip and stop the test made.
    afterEach(async () => {
        await app.query("DELETE FROM users WHERE id = $1", [userId]);
    });

    async function insertTrip(status = "confirmed", replacesTripId: string | null = null) {
        const result = await app.query(
            `INSERT INTO trips (user_id, status, replaces_trip_id, origin_label, distance_m, duration_s, expires_at)
             VALUES ($1, $2, $3, 'Current location', 1200, 300, now() + interval '30 days')
             RETURNING id`,
            [userId, status, replacesTripId],
        );
        return result.rows[0].id as string;
    }

    async function insertStop(tripId: string, position: number, lat = 47.56) {
        await app.query(
            `INSERT INTO trip_stops (trip_id, position, provider_place_id, name, lat, lng)
             VALUES ($1, $2, 'place-1', 'Coffee shop', $3, -52.71)`,
            [tripId, position, lat],
        );
    }

    it("deleting a user deletes their trips and stops", async () => {
        const tripId = await insertTrip();
        await insertStop(tripId, 0);

        await app.query("DELETE FROM users WHERE id = $1", [userId]);

        const trips = await app.query("SELECT 1 FROM trips WHERE id = $1", [tripId]);
        const stops = await app.query("SELECT 1 FROM trip_stops WHERE trip_id = $1", [tripId]);
        expect(trips.rowCount).toBe(0);
        expect(stops.rowCount).toBe(0);
    });

    it("deleting an old trip keeps the trip that replaced it", async () => {
        const oldId = await insertTrip("replaced");
        const newId = await insertTrip("confirmed", oldId);

        await app.query("DELETE FROM trips WHERE id = $1", [oldId]);

        const result = await app.query("SELECT replaces_trip_id FROM trips WHERE id = $1", [newId]);
        expect(result.rows).toEqual([{ replaces_trip_id: null }]);
    });

    // 23514 is Postgres's CHECK violation code, 23505 its UNIQUE violation code.
    it("rejects an unknown status", async () => {
        await expect(insertTrip("finished")).rejects.toMatchObject({ code: "23514" });
    });

    it("rejects a latitude outside -90 to 90", async () => {
        const tripId = await insertTrip();
        await expect(insertStop(tripId, 0, 91)).rejects.toMatchObject({ code: "23514" });
    });

    it("rejects two stops in the same position", async () => {
        const tripId = await insertTrip();
        await insertStop(tripId, 0);
        await expect(insertStop(tripId, 0)).rejects.toMatchObject({ code: "23505" });
    });
});

describe("preferences and idempotency keys", () => {
    let userId: string;

    beforeEach(async () => {
        const result = await app.query("INSERT INTO users DEFAULT VALUES RETURNING id");
        userId = result.rows[0].id;
    });

    afterEach(async () => {
        await app.query("DELETE FROM users WHERE id = $1", [userId]);
    });

    async function insertKey(key: string) {
        await app.query(
            `INSERT INTO idempotency_keys (user_id, key, request_hash, response_status, response_body)
             VALUES ($1, $2, sha256('request'), 201, '{}')`,
            [userId, key],
        );
    }

    it("deleting a user deletes their preferences and idempotency keys", async () => {
        await app.query(
            `INSERT INTO preferences (user_id, key, value) VALUES ($1, 'avoid_tolls', 'true')`,
            [userId],
        );
        await insertKey("key-1");

        await app.query("DELETE FROM users WHERE id = $1", [userId]);

        const preferences = await app.query("SELECT 1 FROM preferences WHERE user_id = $1", [userId]);
        const keys = await app.query("SELECT 1 FROM idempotency_keys WHERE user_id = $1", [userId]);
        expect(preferences.rowCount).toBe(0);
        expect(keys.rowCount).toBe(0);
    });

    // Step 5 relies on this: a second request with the same key fails to insert, so its work is rolled back.
    it("rejects the same idempotency key twice for one user", async () => {
        await insertKey("key-1");
        await expect(insertKey("key-1")).rejects.toMatchObject({ code: "23505" });
    });
});

describe("evaluation events", () => {
    it("rejects an unknown outcome", async () => {
        const insert = app.query(
            `INSERT INTO evaluation_events (source, conversation_id, prompt_version, model, latency_ms, outcome)
             VALUES ('live', gen_random_uuid(), 'planner.v1', 'test-model', 120, 'success')`,
        );
        await expect(insert).rejects.toMatchObject({ code: "23514" });
    });
});

describe("purge", () => {
    async function insertUser(sessionExpiresIn: string) {
        const result = await app.query("INSERT INTO users DEFAULT VALUES RETURNING id");
        const userId = result.rows[0].id as string;
        await app.query(
            `INSERT INTO sessions (user_id, token_hash, expires_at)
             VALUES ($1, sha256(gen_random_uuid()::text::bytea), now() + $2::interval)`,
            [userId, sessionExpiresIn],
        );
        return userId;
    }

    async function insertTrip(userId: string, expiresIn: string) {
        const result = await app.query(
            `INSERT INTO trips (user_id, status, origin_label, distance_m, duration_s, expires_at)
             VALUES ($1, 'confirmed', 'Current location', 1200, 300, now() + $2::interval)
             RETURNING id`,
            [userId, expiresIn],
        );
        return result.rows[0].id as string;
    }

    async function insertKey(userId: string, key: string, age: string) {
        await app.query(
            `INSERT INTO idempotency_keys (user_id, key, request_hash, response_status, response_body, created_at)
             VALUES ($1, $2, sha256('request'), 201, '{}', now() - $3::interval)`,
            [userId, key, age],
        );
    }

    async function insertEvent(age: string) {
        const result = await app.query(
            `INSERT INTO evaluation_events (source, conversation_id, prompt_version, model, latency_ms, outcome, created_at)
             VALUES ('live', gen_random_uuid(), 'planner.v1', 'test-model', 120, 'proposal', now() - $1::interval)
             RETURNING id`,
            [age],
        );
        return result.rows[0].id as string;
    }

    it("removes only expired rows", async () => {
        const activeUser = await insertUser("1 day");
        const expiredUser = await insertUser("-1 minute");
        const freshTrip = await insertTrip(activeUser, "1 day");
        const expiredTrip = await insertTrip(activeUser, "-1 minute");
        await insertKey(activeUser, "fresh", "1 hour");
        await insertKey(activeUser, "old", "25 hours");
        const freshEvent = await insertEvent("1 day");
        const oldEvent = await insertEvent("15 days");

        await purgeExpired(app);

        const users = await app.query("SELECT id FROM users WHERE id = ANY($1)", [[activeUser, expiredUser]]);
        const trips = await app.query("SELECT id FROM trips WHERE id = ANY($1)", [[freshTrip, expiredTrip]]);
        const keys = await app.query("SELECT key FROM idempotency_keys WHERE user_id = $1", [activeUser]);
        const events = await app.query("SELECT id FROM evaluation_events WHERE id = ANY($1)", [[freshEvent, oldEvent]]);
        expect(users.rows).toEqual([{ id: activeUser }]);
        expect(trips.rows).toEqual([{ id: freshTrip }]);
        expect(keys.rows).toEqual([{ key: "fresh" }]);
        expect(events.rows).toEqual([{ id: freshEvent }]);

        await app.query("DELETE FROM users WHERE id = $1", [activeUser]);
        await app.query("DELETE FROM evaluation_events WHERE id = $1", [freshEvent]);
    });
});
