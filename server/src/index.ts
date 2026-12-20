import { createApp } from "./app";
import { loadConfig, loadDotEnv } from "./config";
import { createPool } from "./db/pool";
import { purgeExpired } from "./db/purge";
import { checkedMapsProvider } from "./maps/checked";
import { createFakeMapsProvider } from "./maps/fake";
import { createGoogleMapsProvider } from "./maps/google";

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

const provider =
    config.MAPS_PROVIDER === "google"
        ? createGoogleMapsProvider({ projectId: config.GOOGLE_CLOUD_PROJECT!, dailyLimit: config.GOOGLE_MAPS_DAILY_LIMIT })
        : createFakeMapsProvider();
const maps = checkedMapsProvider(provider);

createApp({ pool, maps, secureCookies: config.NODE_ENV === "production" }).listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT} with ${config.MAPS_PROVIDER} maps`);
});
