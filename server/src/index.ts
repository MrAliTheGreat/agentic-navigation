import { createGeminiModel } from "./ai/gemini";
import { aiOff } from "./ai/model";
import { createApp } from "./app";
import { loadConfig, loadDotEnv } from "./config";
import { createPool } from "./db/pool";
import { purgeExpired } from "./db/purge";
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

const maps =
    config.MAPS_PROVIDER === "google"
        ? createGoogleMapsProvider({ projectId: config.GOOGLE_CLOUD_PROJECT!, dailyLimit: config.GOOGLE_MAPS_DAILY_LIMIT })
        : createFakeMapsProvider();
const model = config.AI_PROVIDER === "gemini" ? createGeminiModel({ projectId: config.GOOGLE_CLOUD_PROJECT! }) : aiOff;

createApp({ pool, maps, model, secureCookies: config.NODE_ENV === "production" }).listen(config.PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${config.PORT} with ${config.MAPS_PROVIDER} maps, AI ${config.AI_PROVIDER}`);
});
