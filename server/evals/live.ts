import { createGeminiModel } from "../src/ai/gemini";
import { loadDotEnv } from "../src/config";
import { CASES } from "./cases";
import { runCase } from "./runner";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const model = createGeminiModel({ projectId });
let passedCount = 0;
let costUsd = 0;
for (const evalCase of CASES) {
    const result = await runCase(evalCase, model);
    if (result.passed) passedCount++;
    for (const trace of result.traces) costUsd += trace.costUsd;
    console.log(`${result.passed ? "PASS" : "FAIL"}  ${result.name}\n      Expected: ${result.expected}\n      Actual:   ${result.actual}\n`);
}
console.log(`${passedCount} of ${CASES.length} passed with ${model.name}, for $${costUsd.toFixed(4)}`);
