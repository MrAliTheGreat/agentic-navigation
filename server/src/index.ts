import { createApp } from "./app";
import { loadConfig, loadDotEnv } from "./config";
import { createPool } from "./db/pool";
import { purgeExpired } from "./db/purge";
import { checkedMapsProvider } from "./maps/checked";
import { createFakeMapsProvider } from "./maps/fake";

loadDotEnv();
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);

await pool.query("SELECT 1");

const ONE_HOUR_MS = 60 * 60 * 1000;
await purgeExpired(pool);
setInterval(() => {
    purgeExpired(pool).catch((err) => console.error("Retention purge failed:", err));
}, ONE_HOUR_MS);

const HOST = "127.0.0.1";

// Simulated places until the Google provider arrives (segment 4d).
const maps = checkedMapsProvider(createFakeMapsProvider());

createApp({ pool, maps, secureCookies: config.NODE_ENV === "production" }).listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT}`);
});
