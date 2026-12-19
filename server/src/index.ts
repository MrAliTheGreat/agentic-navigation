import { createApp } from "./app";
import { loadConfig, loadDotEnv } from "./config";
import { createPool } from "./db/pool";

loadDotEnv();
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await pool.query("SELECT 1");

const HOST = "127.0.0.1";

createApp().listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT}`);
});
