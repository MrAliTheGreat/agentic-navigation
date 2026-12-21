import type { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { HttpError } from "../errors";

export function limitPerMinute(limit: number, countBy?: (req: Request) => string) {
    return rateLimit({
        windowMs: 60_000,
        limit,
        ...(countBy && { keyGenerator: countBy }),
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, _res, next) => next(new HttpError(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again.")),
    });
}
