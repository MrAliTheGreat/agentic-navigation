import { migrate } from "../src/db/migrate";
import { testDatabaseUrl } from "./helpers";

export default async function setup() {
    await migrate(testDatabaseUrl("TEST_DATABASE_OWNER_URL"));
}
