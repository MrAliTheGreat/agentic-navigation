import type { z } from "zod";
import { HttpError } from "./errors";

export function parseRequest<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
    const result = schema.safeParse(data);
    if (!result.success) {
        const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`);
        throw new HttpError(400, "INVALID_REQUEST", problems.join("; "));
    }
    return result.data;
}
