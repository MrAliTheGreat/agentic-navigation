import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createGeminiModel } from "../src/ai/gemini";
import { loadDotEnv } from "../src/config";
import { CASES } from "./cases";
import { type CaseResult, measure, report, runCase } from "./runner";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const model = createGeminiModel({ projectId });
const results: CaseResult[] = [];
for (const evalCase of CASES) {
    const result = await runCase(evalCase, model);
    results.push(result);
    console.log(`${result.passed ? "PASS" : "FAIL"}  ${result.name}: ${result.actual}`);
}

const reportsDir = path.join(import.meta.dirname, "reports");
mkdirSync(reportsDir, { recursive: true });
writeFileSync(path.join(reportsDir, "latest.md"), report(results, model.name, new Date()));
const { passed, cases, costUsd } = measure(results);
console.log(`\n${passed} of ${cases} passed with ${model.name}, for $${costUsd.toFixed(4)}. Report: server/evals/reports/latest.md`);
