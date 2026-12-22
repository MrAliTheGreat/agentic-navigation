import { type NextFunction, type Request, type Response, Router } from "express";
import type { Pool } from "pg";
import { createSession, findSession, refreshSession } from "../db/sessions";
import { HttpError } from "../errors";

const SESSION_COOKIE = "sid";

function sessionToken(req: Request): string | null {
    const token = req.cookies[SESSION_COOKIE];
    return typeof token === "string" ? token : null;
}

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

    router.post("/session", async (req, res) => {
        const token = sessionToken(req);
        const existing = token && (await refreshSession(pool, token));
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

export function requireUser(pool: Pool) {
    return async (req: Request, _res: Response, next: NextFunction) => {
        const token = sessionToken(req);
        const session = token && (await findSession(pool, token));
        if (!session) {
            throw new HttpError(401, "UNAUTHENTICATED", "No valid session. Reload the page to start a new one.");
        }
        req.userId = session.userId;
        next();
    };
}
