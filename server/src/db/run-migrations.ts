import { loadDotEnv } from "../config";
import { migrate } from "./migrate";

loadDotEnv();

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
    console.error("DATABASE_OWNER_URL is not set. Add it to .env.");
    process.exit(1);
}

const applied = await migrate(url);
console.log(applied.length > 0 ? `Applied: ${applied.join(", ")}` : "Database is already up to date.");
