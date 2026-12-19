import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const MIGRATIONS_DIR = path.join(import.meta.dirname, "migrations");

export async function migrate(connectionString: string): Promise<string[]> {
    const client = new pg.Client({ connectionString });
    await client.connect();

    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name text PRIMARY KEY,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        `);
        const result = await client.query<{ name: string }>("SELECT name FROM schema_migrations");
        const alreadyApplied = new Set(result.rows.map((row) => row.name));

        const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql")).sort();
        const applied: string[] = [];

        for (const file of files) {
            if (alreadyApplied.has(file)) continue;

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
            applied.push(file);
        }

        return applied;
    } finally {
        await client.end();
    }
}
