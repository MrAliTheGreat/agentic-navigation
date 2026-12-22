import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express, { type Request } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import type { ModelAdapter } from "./ai/model";
import { HttpError, errorHandler, notFound } from "./errors";
import { mapsRouter } from "./http/maps";
import { planRouter } from "./http/plan";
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

function limitPerMinute(limit: number, countBy?: (req: Request) => string) {
    return rateLimit({
        windowMs: 60_000,
        limit,
        ...(countBy && { keyGenerator: countBy }),
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, _res, next) => next(new HttpError(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again.")),
    });
}

type AppOptions = {
    pool: Pool;
    maps: MapsProvider;
    model: ModelAdapter;
    secureCookies?: boolean;
};

export function createApp({ pool, maps, model, secureCookies = false }: AppOptions) {
    const app = express();
    app.use(limitPerMinute(100));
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
    app.use("/api/plan", limitPerMinute(10, (req) => req.userId));
    app.use("/api", planRouter(pool, maps, model));
    app.use(notFound);
    app.use(errorHandler);

    return app;
}
