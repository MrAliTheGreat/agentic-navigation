import pg from "pg";

export function createPool(connectionString: string) {
    const pool = new pg.Pool({ connectionString });
    pool.on("error", (err) => console.error("Idle database connection failed:", err.message));
    return pool;
}

// Runs `work` in one transaction: every query in it is saved together, or none is if anything throws.
export async function withTransaction<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (err) {
        await client.query("ROLLBACK");
        throw err;
    } finally {
        client.release();
    }
}

export async function purgeExpired(pool: pg.Pool) {
    await pool.query("DELETE FROM sessions WHERE expires_at < now()");
    // A user with no session left can never sign back in, so all their data goes too (through ON DELETE CASCADE).
    await pool.query("DELETE FROM users WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.user_id = users.id)");
    await pool.query("DELETE FROM trips WHERE expires_at < now()");
    await pool.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'");
    await pool.query("DELETE FROM evaluation_events WHERE created_at < now() - interval '14 days'");
}
