import { describe, expect, it, vi } from "vitest";
import { createGeminiModel } from "../src/ai/gemini";
import type { ModelMessage, ModelRequest } from "../src/ai/model";
import { toolDefinitions } from "../src/ai/tools";

// No test here reaches Google: the login and fetch are stubs.
const authClient: any = { getRequestHeaders: async () => new Headers({ Authorization: "Bearer test-token" }) };

function modelAnswering(...answers: { status?: number; body: unknown }[]) {
    const fetch = vi.fn(async (_url: any, _init?: RequestInit) => {
        const { status = 200, body } = answers.shift()!;
        return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    });
    const model = createGeminiModel({ projectId: "test-project", fetch: fetch as any, authClient });
    const sent = (call: number) => JSON.parse(fetch.mock.calls[call][1]!.body as string);
    return { model, fetch, sent };
}

const request = (messages: ModelMessage[] = [{ role: "user", text: "Take me to the mall" }], timeoutMs = 5_000): ModelRequest => ({
    system: "You plan trips.",
    messages,
    tools: toolDefinitions,
    timeoutMs,
});

const callTwoTools = {
    candidates: [
        {
            finishReason: "STOP",
            content: {
                role: "model",
                parts: [
                    { functionCall: { id: "g1", name: "geocode_place", args: { query: "mall" } }, thoughtSignature: "c2lnbmVk" },
                    { functionCall: { name: "search_nearby_places", args: { query: "gas" } } },
                ],
            },
        },
    ],
    usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 30, thoughtsTokenCount: 12 },
};

describe("gemini adapter", () => {
    it("asks the global endpoint for a tool call, with schemas Gemini understands", async () => {
        const { model, fetch, sent } = modelAnswering({ body: callTwoTools });

        const answer = await model.generate(request());

        expect(String(fetch.mock.calls[0][0])).toContain("projects/test-project/locations/global/publishers/google/models/gemini-3.1-flash-lite");
        const body = sent(0);
        expect(body.toolConfig.functionCallingConfig.mode).toBe("ANY");
        expect(body.generationConfig.temperature).toBeUndefined();
        expect(body.tools[0].functionDeclarations.map((tool: any) => tool.name)).toEqual(toolDefinitions.map((tool) => tool.name));
        expect(JSON.stringify(body.tools)).not.toMatch(/\$schema|"pattern"|"default"|maxLength/);

        expect(answer.toolCalls).toEqual([
            { id: "g1", name: "geocode_place", args: { query: "mall" } },
            { id: expect.any(String), name: "search_nearby_places", args: { query: "gas" } },
        ]);
        expect(answer.usage).toEqual({ tokensIn: 900, tokensOut: 42 });
    });

    it("sends its signed turn back unchanged, followed by all results in one message", async () => {
        const { model, sent } = modelAnswering({ body: callTwoTools }, { body: callTwoTools });
        const messages: ModelMessage[] = [{ role: "user", text: "Take me to the mall" }];

        const { text, toolCalls, raw } = await model.generate(request(messages));
        messages.push({ role: "model", text, toolCalls, raw });
        for (const call of toolCalls) messages.push({ role: "tool", callId: call.id, name: call.name, result: { places: [] } });
        await model.generate(request(messages));

        const { contents } = sent(1);
        expect(contents).toHaveLength(3);
        expect(contents[1]).toEqual(callTwoTools.candidates[0].content);
        expect(contents[2]).toEqual({
            role: "user",
            parts: [
                { functionResponse: { id: "g1", name: "geocode_place", response: { output: { places: [] } } } },
                { functionResponse: { name: "search_nearby_places", response: { output: { places: [] } } } },
            ],
        });
    });

    it("retries once when Google is busy, then gives up", async () => {
        const busy = { status: 503, body: { error: { code: 503, message: "Overloaded" } } };
        const recovers = modelAnswering(busy, { body: callTwoTools });
        await expect(recovers.model.generate(request())).resolves.toMatchObject({ toolCalls: [{ id: "g1" }, {}] });

        const stays = modelAnswering(busy, busy, busy);
        await expect(stays.model.generate(request())).rejects.toMatchObject({ kind: "unavailable" });
        expect(stays.fetch).toHaveBeenCalledTimes(2);
    });

    it("doesn't retry a refused request, and never puts the token in the error", async () => {
        const { model, fetch } = modelAnswering({ status: 403, body: { error: { code: 403, message: "Permission denied" } } });
        const error = await model.generate(request()).catch((err) => err);
        expect(error).toMatchObject({ kind: "unavailable", message: expect.stringContaining("Permission denied") });
        expect(error.message).not.toContain("test-token");
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("stops waiting at the time limit", async () => {
        const hangs = (_url: unknown, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
        const model = createGeminiModel({ projectId: "test-project", fetch: hangs as any, authClient });

        const startedAt = Date.now();
        await expect(model.generate(request(undefined, 50))).rejects.toMatchObject({ kind: "timeout" });
        expect(Date.now() - startedAt).toBeLessThan(1_000);
    });

    it("reports an empty answer instead of passing it on", async () => {
        const { model } = modelAnswering({ body: { candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] } });
        await expect(model.generate(request())).rejects.toMatchObject({
            kind: "bad_response",
            message: expect.stringContaining("MALFORMED_FUNCTION_CALL"),
        });
    });
});
