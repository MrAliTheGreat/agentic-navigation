import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";

type Session = { userId: string; expiresAt: Date };

// Only this hash is stored, so a leaked database can't be used to sign in.
export function hashToken(token: string) {
    return createHash("sha256").update(token).digest();
}

// One statement creates both rows, so there is never a user without a session.
export async function createSession(pool: Pool) {
    const token = randomBytes(32).toString("base64url");
    const result = await pool.query<Session>(
        `WITH new_user AS (INSERT INTO users DEFAULT VALUES RETURNING id)
         INSERT INTO sessions (user_id, token_hash, expires_at)
         SELECT id, $1, now() + interval '30 days' FROM new_user
         RETURNING user_id AS "userId", expires_at AS "expiresAt"`,
        [hashToken(token)],
    );
    return { token, ...result.rows[0] };
}

// Each visit moves the expiry 30 days out, so only users who stop coming back are purged.
export async function refreshSession(pool: Pool, token: string) {
    const result = await pool.query<Session>(
        `UPDATE sessions SET expires_at = now() + interval '30 days'
         WHERE token_hash = $1 AND expires_at > now()
         RETURNING user_id AS "userId", expires_at AS "expiresAt"`,
        [hashToken(token)],
    );
    return result.rows[0] ?? null;
}

// Read-only lookup for every protected request. Only POST /api/session extends the expiry.
export async function findSession(pool: Pool, token: string) {
    const result = await pool.query<Session>(
        `SELECT user_id AS "userId", expires_at AS "expiresAt" FROM sessions WHERE token_hash = $1 AND expires_at > now()`,
        [hashToken(token)],
    );
    return result.rows[0] ?? null;
}
