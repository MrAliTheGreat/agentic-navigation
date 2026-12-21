import { randomUUID } from "node:crypto";
import { ApiError, type Content, FunctionCallingConfigMode, GoogleGenAI, type GoogleGenAIOptions, type Part } from "@google/genai";
import { ModelError, type ModelAdapter, type ModelMessage } from "./model";

export const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite";

export type GeminiOptions = {
    projectId: string;
    location?: string;
    model?: string;
    fetch?: typeof fetch;
    authClient?: NonNullable<GoogleGenAIOptions["googleAuthOptions"]>["authClient"];
};

const SCHEMA_KEYWORDS = new Set([
    "type", "description", "enum", "items", "minItems", "maxItems", "minimum", "maximum", "properties", "additionalProperties", "required",
]);

function geminiSchema(schema: any): any {
    const kept: any = Object.fromEntries(Object.entries(schema).filter(([key]) => SCHEMA_KEYWORDS.has(key)));
    if (kept.items) kept.items = geminiSchema(kept.items);
    if (kept.properties) {
        kept.properties = Object.fromEntries(Object.entries(kept.properties).map(([name, value]) => [name, geminiSchema(value)]));
    }
    return kept;
}

function geminiContents(messages: ModelMessage[]) {
    const contents: Content[] = [];
    const geminiIds = new Set<string>();

    for (const message of messages) {
        if (message.role === "user") {
            contents.push({ role: "user", parts: [{ text: message.text }] });
        } else if (message.role === "model") {
            const content = message.raw as Content;
            contents.push(content);
            for (const part of content.parts ?? []) if (part.functionCall?.id) geminiIds.add(part.functionCall.id);
        } else {
            const id = geminiIds.has(message.callId) ? message.callId : undefined;
            const part: Part = { functionResponse: { id, name: message.name, response: { output: message.result } } };
            const last = contents[contents.length - 1];
            if (last?.parts?.[0]?.functionResponse) last.parts.push(part);
            else contents.push({ role: "user", parts: [part] });
        }
    }
    return contents;
}

export function createGeminiModel({ projectId, location = "global", model = DEFAULT_GEMINI_MODEL, fetch, authClient }: GeminiOptions): ModelAdapter {
    const ai = new GoogleGenAI({
        enterprise: true,
        project: projectId,
        location,
        googleAuthOptions: authClient && { authClient },
        httpOptions: { fetch, retryOptions: { attempts: 2, initialDelay: 0.5 } },
    });

    return {
        name: model,
        async generate({ system, messages, tools, timeoutMs }) {
            const signal = AbortSignal.timeout(timeoutMs);
            const request = ai.models.generateContent({
                model,
                contents: geminiContents(messages),
                config: {
                    systemInstruction: system,
                    tools: [
                        {
                            functionDeclarations: tools.map((tool) => ({
                                name: tool.name,
                                description: tool.description,
                                parametersJsonSchema: geminiSchema(tool.parameters),
                            })),
                        },
                    ],
                    toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY } },
                    maxOutputTokens: 2_048,
                    abortSignal: signal,
                },
            });

            let response: Awaited<typeof request>;
            try {
                response = await request;
            } catch (err) {
                if (signal.aborted) throw new ModelError("timeout", `Gemini didn't answer within ${timeoutMs} ms.`);
                const status = err instanceof ApiError ? ` (HTTP ${err.status})` : "";
                throw new ModelError("unavailable", `Gemini failed${status}: ${(err as Error).message.slice(0, 300)}`);
            }

            const candidate = response.candidates?.[0];
            const parts = candidate?.content?.parts ?? [];
            if (parts.length === 0) {
                throw new ModelError("bad_response", `Gemini gave an empty answer (${candidate?.finishReason ?? "no reason given"}).`);
            }
            const text = parts.filter((part) => part.text && !part.thought).map((part) => part.text).join("");
            const usage = response.usageMetadata;
            return {
                text: text || null,
                toolCalls: parts.flatMap(({ functionCall }) =>
                    functionCall ? [{ id: functionCall.id ?? randomUUID(), name: functionCall.name ?? "", args: functionCall.args }] : [],
                ),
                raw: candidate?.content,
                usage: {
                    tokensIn: usage?.promptTokenCount ?? 0,
                    tokensOut: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
                },
            };
        },
    };
}
