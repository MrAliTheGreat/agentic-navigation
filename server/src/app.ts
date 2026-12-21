import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { errorHandler, HttpError, notFound } from "./errors";
import { mapsRouter } from "./http/maps";
import { requireUser, sessionRouter } from "./http/session";
import { tripsRouter } from "./http/trips";
import type { MapsProvider } from "./maps/provider";

declare global {
    namespace Express {
        interface Request {
            id: string;
            userId: string;
        }
    }
}

type AppOptions = {
    pool: Pool;
    maps: MapsProvider;
    secureCookies?: boolean;
};

export function createApp({ pool, maps, secureCookies = false }: AppOptions) {
    const app = express();
    app.use(
        rateLimit({
            windowMs: 60_000,
            limit: 100,
            standardHeaders: "draft-8",
            legacyHeaders: false,
            handler: (_req, _res, next) => next(new HttpError(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again.")),
        }),
    );
    app.use(express.json({ limit: "10kb" }));
    app.use(cookieParser());
    app.use((req, res, next) => {
        req.id = randomUUID();
        res.setHeader("X-Request-Id", req.id);
        next();
    });
    app.get("/api/health", (_req, res) => {
        res.json({ status: "ok" });
    });
    app.use("/api", sessionRouter(pool, secureCookies));
    app.use("/api", requireUser(pool));
    app.use("/api", mapsRouter(maps));
    app.use("/api", tripsRouter(pool));
    app.use(notFound);
    app.use(errorHandler);

    return app;
}
