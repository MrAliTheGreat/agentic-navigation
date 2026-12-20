import { rateLimit } from "express-rate-limit";
import { HttpError } from "./errors";

export function perIpRateLimit() {
    return rateLimit({
        windowMs: 60_000,
        limit: 100,
        // Tells the client its limit and when to retry, in the standard RateLimit headers.
        standardHeaders: "draft-8",
        legacyHeaders: false,
        handler: (_req, _res, next) => {
            next(new HttpError(429, "RATE_LIMITED", "Too many requests. Wait a minute and try again."));
        },
    });
}
