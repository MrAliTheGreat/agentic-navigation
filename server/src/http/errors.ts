import type { NextFunction, Request, Response } from "express";
import { MapsError } from "../maps/provider";

function sendError(res: Response, status: number, code: string, message: string) {
    res.status(status).json({ error: { code, message } });
}

export class HttpError extends Error {
    status: number;
    code: string;

    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function notFound(req: Request, res: Response) {
    sendError(res, 404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
}

// 4 arguments = Express error handler
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
    if (err instanceof HttpError) {
        sendError(res, err.status, err.code, err.message);
    } else if (err instanceof MapsError && err.kind === "timeout") {
        sendError(res, 504, "MAPS_TIMEOUT", "The maps service didn't answer in time. Try again.");
    } else if (err instanceof MapsError && err.kind === "no_route") {
        sendError(res, 422, "NO_ROUTE", "No driving route connects these places.");
    } else if (err instanceof MapsError) {
        sendError(res, 502, "MAPS_UNAVAILABLE", "The maps service isn't working right now. Try again in a moment.");
    } else if (err.type === "entity.parse.failed") {
        sendError(res, 400, "INVALID_JSON", "Request body is not valid JSON");
    } else if (err.type === "entity.too.large") {
        sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    } else {
        console.error(`[${req.id}] Unhandled error:`, err);
        sendError(res, 500, "INTERNAL", "Something went wrong");
    }
}
