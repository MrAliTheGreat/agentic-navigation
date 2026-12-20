import { loadDotEnv } from "../../src/config";

loadDotEnv();

// Tests may delete data, so they refuse any database whose name doesn't end in _test.
export function testDatabaseUrl(name: string) {
    const url = process.env[name];
    if (!url) throw new Error(`${name} is not set. Add it to .env.`);
    if (!new URL(url).pathname.endsWith("_test")) {
        throw new Error(`${name} must point to a database whose name ends in _test`);
    }
    return url;
}
