import { describe, expect, it } from "vitest";
import { ModelError, type ModelRequest, createScriptedModel } from "../src/ai/model";

describe("scripted model", () => {
    const request = (text: string): ModelRequest => ({ system: "", messages: [{ role: "user", text }], tools: [], timeoutMs: 1000 });

    it("gives its answers in order, each tool call with its own id", async () => {
        const { model } = createScriptedModel([
            { toolCalls: [{ name: "first", args: { a: 1 } }, { name: "second", args: {} }] },
            { text: "done" },
        ]);

        const one = await model.generate(request("hi"));
        const two = await model.generate(request("hi"));

        expect(one.toolCalls).toEqual([
            { id: "call_1", name: "first", args: { a: 1 } },
            { id: "call_2", name: "second", args: {} },
        ]);
        expect(two).toMatchObject({ text: "done", toolCalls: [] });
    });

    it("keeps each request as it was when it was sent", async () => {
        const { model, requests } = createScriptedModel([{ text: "ok" }]);
        const sent = request("first message");

        await model.generate(sent);
        sent.messages.push({ role: "user", text: "added later" });

        expect(requests[0].messages).toEqual([{ role: "user", text: "first message" }]);
    });

    it("throws a planned error, and fails when the script runs out", async () => {
        const { model } = createScriptedModel([new ModelError("timeout", "Too slow")]);
        await expect(model.generate(request("hi"))).rejects.toMatchObject({ kind: "timeout" });
        await expect(model.generate(request("hi"))).rejects.toThrow("only 1 steps");
    });
});
