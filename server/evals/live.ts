import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createGeminiModel } from "../src/ai/gemini";
import { PROMPT_VERSION } from "../src/ai/planner";
import { loadDotEnv } from "../src/config";
import { CASES } from "./cases";
import { type CaseResult, measure, RECORDING_PATH, type Recorded, type Recording, recordingModel, report, runCase } from "./runner";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const model = createGeminiModel({ projectId });
const recording: Recording = { model: model.name, promptVersion: PROMPT_VERSION, cases: {} };
const results: CaseResult[] = [];
for (const evalCase of CASES) {
    const answers: Recorded[] = [];
    const result = await runCase(evalCase, recordingModel(model, answers));
    results.push(result);
    recording.cases[evalCase.name] = { answers, passed: result.passed, actual: result.actual };
    console.log(`${result.passed ? "PASS" : "FAIL"}  ${result.name}: ${result.actual}`);
}

const reportsDir = path.join(import.meta.dirname, "reports");
mkdirSync(reportsDir, { recursive: true });
writeFileSync(path.join(reportsDir, "latest.md"), report(results, model.name, new Date()));
writeFileSync(RECORDING_PATH, `${JSON.stringify(recording, null, 2)}\n`);

const { passed, cases, costUsd } = measure(results);
console.log(`\n${passed} of ${cases} passed with ${model.name}, for $${costUsd.toFixed(4)}.`);
console.log("Written: server/evals/reports/latest.md and server/evals/recording.json");
