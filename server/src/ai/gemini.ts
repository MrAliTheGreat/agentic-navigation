import { type Content, FunctionCallingConfigMode, type GenerateContentResponse, GoogleGenAI, type GoogleGenAIOptions } from "@google/genai";
import type { ModelAdapter, ModelMessage } from "./model";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
// export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

const USD_PER_MILLION_TOKENS: Record<string, { input: number; output: number }> = {
    "gemini-3.8-flash":      { input: 0.75, output: 3.75 },
    "gemini-3.5-flash-lite": { input: 0.30, output: 2.50 },
    "gemini-3.1-flash-lite": { input: 0.25, output: 1.50 },
};

type GeminiOptions = {
    projectId: string;
    model?: string;
    fetch?: typeof globalThis.fetch;
    googleAuthOptions?: GoogleGenAIOptions["googleAuthOptions"];
};

const UNSUPPORTED_KEYWORDS = ["$schema", "pattern", "default", "minLength", "maxLength"];

function geminiSchema(schema: object) {
    return JSON.parse(JSON.stringify(schema, (key, value) => (UNSUPPORTED_KEYWORDS.includes(key) ? undefined : value)));
}

function geminiContent(message: ModelMessage): Content {
    if (message.role === "user") return { role: "user", parts: [{ text: message.text }] };
    if (message.role === "model") return message.raw as Content;
    const parts = message.results.map(({ id, name, result }) => ({ functionResponse: { id, name, response: { output: result } } }));
    return { role: "user", parts };
}

function findUsage({ usageMetadata }: GenerateContentResponse, price: { input: number; output: number }) {
    const tokensIn = usageMetadata?.promptTokenCount ?? 0;
    const tokensOut = (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0);
    const costUsd = (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
    return { tokensIn, tokensOut, costUsd };
}

export function createGeminiModel({ projectId, model = DEFAULT_GEMINI_MODEL, fetch, googleAuthOptions }: GeminiOptions): ModelAdapter {
    const price = USD_PER_MILLION_TOKENS[model];
    if (!price) throw new Error(`The price of ${model} is unknown. Add it to gemini.ts.`);

    const gemini = new GoogleGenAI({
        enterprise: true,
        project: projectId,
        location: "global",
        googleAuthOptions,
        httpOptions: { fetch, retryOptions: { attempts: 2, initialDelay: 0.5 } },
    });

    return {
        name: model,
        async generate({ system, messages, tools, timeoutMs }) {
            const functionDeclarations = tools.map(({ name, description, parameters }) => ({
                name,
                description,
                parametersJsonSchema: geminiSchema(parameters),
            }));
            const response = await gemini.models.generateContent({
                model,
                contents: messages.map(geminiContent),
                config: {
                    systemInstruction: system,
                    tools: [{ functionDeclarations }],
                    toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY } },
                    maxOutputTokens: 2_048,
                    abortSignal: AbortSignal.timeout(timeoutMs),
                },
            });

            const [candidate] = response.candidates ?? [];
            const toolCalls = response.functionCalls ?? [];
            if (toolCalls.length === 0) throw new Error(`Gemini made no tool call (${candidate?.finishReason ?? "no reason given"})`);

            return {
                toolCalls: toolCalls.map(({ id, name = "", args }) => ({ id, name, args })),
                raw: candidate.content,
                usage: findUsage(response, price),
            };
        },
    };
}
