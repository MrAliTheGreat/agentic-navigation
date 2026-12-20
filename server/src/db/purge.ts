import type { Pool } from "pg";

export async function purgeExpired(pool: Pool) {
    await pool.query("DELETE FROM sessions WHERE expires_at < now()");
    // A user with no session left can never sign back in, so all their data goes too (through ON DELETE CASCADE).
    await pool.query("DELETE FROM users WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.user_id = users.id)");
    await pool.query("DELETE FROM trips WHERE expires_at < now()");
    await pool.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'");
    await pool.query("DELETE FROM evaluation_events WHERE created_at < now() - interval '14 days'");
}
