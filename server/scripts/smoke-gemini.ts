import { newConversation } from "../src/ai/conversations";
import { createGeminiModel } from "../src/ai/gemini";
import { systemPrompt } from "../src/ai/planner";
import { runTool, toolDefinitions } from "../src/ai/tools";
import { loadDotEnv } from "../src/config";
import { createFakeMapsProvider } from "../src/maps/fake";

loadDotEnv();
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) {
    console.error("GOOGLE_CLOUD_PROJECT is not set. Add it to .env.");
    process.exit(1);
}

const model = createGeminiModel({ projectId });
const conversation = newConversation("smoke-test");
const { messages } = conversation;
const context = { maps: createFakeMapsProvider(), conversation, origin: { lat: 47.5615, lng: -52.712 } };
messages.push({ role: "user", text: "Take me to the Avalon Mall and stop for gas on the way. I need to be there by 4:30 pm." });

try {
    for (const step of [1, 2]) {
        const startedAt = Date.now();
        const answer = await model.generate({ system: systemPrompt({ hasOrigin: true }), messages, tools: toolDefinitions, timeoutMs: 10_000 });
        console.log(`${step}. ${model.name}: ${Date.now() - startedAt} ms, ${answer.usage.tokensIn} tokens in, ${answer.usage.tokensOut} out`);
        messages.push({ role: "model", raw: answer.raw });

        const results = [];
        for (const call of answer.toolCalls) {
            const outcome = await runTool(call, context);
            console.log(`   ${call.name}(${JSON.stringify(call.args)}) → ${outcome.kind}${"message" in outcome ? `: ${outcome.message}` : ""}`);
            results.push({ id: call.id, name: call.name, result: outcome });
        }
        messages.push({ role: "tools", results });
    }
    console.log("Gemini works.");
} catch (err) {
    console.error(`Failed: ${(err as Error).message}`);
    process.exit(1);
}
