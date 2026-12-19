import { randomUUID } from "node:crypto";
import express from "express";
import { errorHandler, notFound } from "./http/errors";

declare global {
    namespace Express {
        interface Request {
            id: string;
        }
    }
}

export function createApp() {
    const app = express();
    app.use(express.json({ limit: "10kb" }));
    app.use((req, res, next) => {
        req.id = randomUUID();
        res.setHeader("X-Request-Id", req.id);
        next();
    });
    app.get("/api/health", (_req, res) => {
        res.json({ status: "ok" });
    });
    app.use(notFound);
    app.use(errorHandler);

    return app;
}
