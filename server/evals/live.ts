import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createGeminiModel } from "../src/ai/gemini";
import { PROMPT_VERSION } from "../src/ai/prompt";
import { loadDotEnv } from "../src/config";
import { CASES } from "./cases";
import { measure, reportMarkdown } from "./report";
import { type CaseResult, RECORDING_PATH, type Recorded, type Recording, recordingModel, runCase } from "./runner";

const REPORT_PATH = path.join(import.meta.dirname, "reports", "latest.md");

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) throw new Error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");

const model = createGeminiModel({ projectId });
const results: CaseResult[] = [];
const recording: Recording = { model: model.name, promptVersion: PROMPT_VERSION, cases: {} };

for (const evalCase of CASES) {
    const answers: Recorded[] = [];
    const result = await runCase(evalCase, recordingModel(model, answers));
    results.push(result);
    recording.cases[evalCase.name] = { answers, passed: result.passed, actual: result.actual };
    console.log(`${result.passed ? "PASS" : "FAIL"}  ${result.name}: ${result.actual}`);
}

mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
writeFileSync(REPORT_PATH, reportMarkdown(results, model.name, new Date()));
writeFileSync(RECORDING_PATH, `${JSON.stringify(recording, null, 2)}\n`);
const { passed, cases, costUsd } = measure(results);
console.log(`\n${passed} of ${cases} passed with ${model.name}, for $${costUsd.toFixed(4)}.`);
console.log("Written: server/evals/reports/latest.md and server/evals/recording.json");
