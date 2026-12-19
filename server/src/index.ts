import path from "node:path";
import { createApp } from "./app";
import { loadConfig } from "./config";

try {
    process.loadEnvFile(path.resolve(import.meta.dirname, "../../.env"));
} catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}

const config = loadConfig();

const HOST = "127.0.0.1";

createApp().listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT}`);
});
