import type { NextFunction, Request, Response } from "express";
import type { z } from "zod";
import { MapsError } from "./maps/provider";

export class HttpError extends Error {
    status: number;
    code: string;

    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function parseRequest<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
    const result = schema.safeParse(data);
    if (!result.success) {
        const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`);
        throw new HttpError(400, "INVALID_REQUEST", problems.join("; "));
    }
    return result.data;
}

function sendError(res: Response, status: number, code: string, message: string) {
    res.status(status).json({ error: { code, message } });
}

export function notFound(req: Request, res: Response) {
    sendError(res, 404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
}

// 4 arguments = Express error handler
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
    if (err instanceof HttpError) {
        sendError(res, err.status, err.code, err.message);
    } else if (err instanceof MapsError) {
        sendError(res, err.kind === "no_route" ? 422 : 502, `MAPS_${err.kind.toUpperCase()}`, err.message);
    } else if (err.type === "entity.parse.failed") {
        sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON");
    } else if (err.type === "entity.too.large") {
        sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    } else {
        console.error(`[${req.id}] Unhandled error:`, err);
        sendError(res, 500, "INTERNAL", "Something went wrong");
    }
}
