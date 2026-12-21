import type { ModelAdapter, ModelRequest, ToolCall } from "../../src/ai/model";

// Stands in for Gemini. Each step is the tool calls to answer with, or an error to throw.
// It keeps a copy of every request, so a test can check what the model was sent.
export function createScriptedModel(steps: (ToolCall[] | Error)[]) {
    const requests: ModelRequest[] = [];
    const model: ModelAdapter = {
        name: "scripted",
        async generate(request) {
            const step = steps[requests.length];
            requests.push(structuredClone(request));
            if (!step) throw new Error(`The script has only ${steps.length} steps`);
            if (step instanceof Error) throw step;
            return { toolCalls: step, raw: step, usage: { tokensIn: 100, tokensOut: 20, costUsd: 0.0001 } };
        },
    };
    return { model, requests };
}
