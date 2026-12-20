import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        // Migrates the test database once, before any test file runs.
        globalSetup: "test/helpers/global-setup.ts",
        // Test files share one database, so they run one at a time.
        fileParallelism: false,
    },
});
