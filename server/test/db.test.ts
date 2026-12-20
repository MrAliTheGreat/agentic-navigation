import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDotEnv } from "../src/config";
import { migrate } from "../src/db/migrate";
import { createPool } from "../src/db/pool";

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
