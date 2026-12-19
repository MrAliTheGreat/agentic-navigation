import path from "node:path";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { createPool } from "./db/pool";

try {
    process.loadEnvFile(path.resolve(import.meta.dirname, "../../.env"));
} catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await pool.query("SELECT 1");

const HOST = "127.0.0.1";

createApp().listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT}`);
});
