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
