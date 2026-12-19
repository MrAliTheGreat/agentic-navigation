import pg from "pg";

export function createPool(connectionString: string) {
    const pool = new pg.Pool({ connectionString });
    pool.on("error", (err) => console.error("Idle database connection failed:", err.message));
    return pool;
}
