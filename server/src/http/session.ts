import { type NextFunction, type Request, type Response, Router } from "express";
import type { Pool } from "pg";
import { createSession, findSession, refreshSession } from "../db/sessions";
import { HttpError } from "./errors";

export const SESSION_COOKIE = "sid";

export function sessionRouter(pool: Pool, secureCookies: boolean) {
    const router = Router();

    function setSessionCookie(res: Response, token: string, expiresAt: Date) {
        res.cookie(SESSION_COOKIE, token, {
            // Page scripts can't read it, so an injected script can't steal it.
            httpOnly: true,
            // The browser never sends it on requests started by another site, which blocks CSRF.
            sameSite: "strict",
            // Sent over HTTPS only. Off in development, which runs on plain http://localhost.
            secure: secureCookies,
            path: "/api",
            expires: expiresAt,
        });
    }

    // The browser calls this on page load.
    router.post("/session", async (req, res) => {
        const token = req.cookies[SESSION_COOKIE];
        const existing = typeof token === "string" ? await refreshSession(pool, token) : null;
        if (existing) {
            setSessionCookie(res, token, existing.expiresAt);
            res.json({ created: false });
            return;
        }

        const session = await createSession(pool);
        setSessionCookie(res, session.token, session.expiresAt);
        res.status(201).json({ created: true });
    });

    return router;
}

// Runs before every /api route registered after it. A route added later is protected by default.
export function requireUser(pool: Pool) {
    return async (req: Request, _res: Response, next: NextFunction) => {
        const token = req.cookies[SESSION_COOKIE];
        const session = typeof token === "string" ? await findSession(pool, token) : null;
        if (!session) {
            throw new HttpError(401, "UNAUTHENTICATED", "No valid session. Reload the page to start a new one.");
        }
        req.userId = session.userId;
        next();
    };
}
