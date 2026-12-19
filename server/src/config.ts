import path from "node:path";
import { z } from "zod";

const ConfigSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.url(),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadDotEnv() {
    try {
        process.loadEnvFile(path.resolve(import.meta.dirname, "../../.env"));
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const result = ConfigSchema.safeParse(env);
    if (!result.success) {
        const problems = result.error.issues
            .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
            .join("\n");
        throw new Error(`Invalid environment configuration:\n${problems}`);
    }
    return result.data;
}
