import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const MIGRATIONS_DIR = path.join(import.meta.dirname, "migrations");

async function findPending(client: pg.Client) {
    await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name text PRIMARY KEY,
            applied_at timestamptz NOT NULL DEFAULT now()
        )
    `);
    const result = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
    const applied = new Set(result.rows.map((row) => row.name));

    const files = await readdir(MIGRATIONS_DIR);
    return files.filter((file) => file.endsWith(".sql") && !applied.has(file)).sort();
}

async function apply(client: pg.Client, file: string) {
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
    await client.query("BEGIN");
    try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
    } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
}

export async function migrate(connectionString: string) {
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
        const pending = await findPending(client);
        for (const file of pending) await apply(client, file);
        return pending;
    } finally {
        await client.end();
    }
}
