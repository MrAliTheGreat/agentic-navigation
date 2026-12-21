import { afterEach, describe, expect, it, vi } from "vitest";
import { createConversationStore, createEvidence } from "../src/ai/conversations";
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

describe("evidence", () => {
    const place = (id: string) => ({ id, name: id, address: null, location: { lat: 47.5, lng: -52.7 }, types: [], description: null, accessibleParking: null });

    it("gives each place its own ref, and the same place the same ref again", () => {
        const evidence = createEvidence();
        expect(evidence.addPlace(place("mall"))).toBe("place:p1");
        expect(evidence.addPlace(place("cafe"))).toBe("place:p2");
        expect(evidence.addPlace(place("mall"))).toBe("place:p1");
        expect(evidence.getPlace("place:p2")?.id).toBe("cafe");
    });

    it("knows nothing about a ref that no tool returned", () => {
        const evidence = createEvidence();
        evidence.addPlace(place("mall"));
        for (const ref of ["place:p9", "mall", "", "__proto__"]) expect(evidence.getPlace(ref)).toBeUndefined();
        expect(evidence.getRoute("place:p1")).toBeUndefined();
    });
});

describe("conversations", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("are found again by their own user only", () => {
        const store = createConversationStore();
        const { id } = store.start("alice");
        expect(store.find(id, "alice")?.id).toBe(id);
        expect(store.find(id, "bob")).toBeNull();
        expect(store.find("missing", "alice")).toBeNull();
    });

    it("don't share evidence", () => {
        const store = createConversationStore();
        const first = store.start("alice");
        const second = store.start("alice");
        first.evidence.addRoute({ origin: { lat: 0, lng: 0 }, stopRefs: [], route: { distanceM: 1, durationS: 1, path: [], waypointOrder: [] } });
        expect(first.evidence.getRoute("route:r1")).toBeDefined();
        expect(second.evidence.getRoute("route:r1")).toBeUndefined();
    });

    it("expire 30 minutes after their last use", () => {
        vi.useFakeTimers();
        const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000);
        const store = createConversationStore();
        const { id } = store.start("alice");

        minutes(29);
        expect(store.find(id, "alice")).not.toBeNull();
        minutes(29);
        expect(store.find(id, "alice")).not.toBeNull();
        minutes(31);
        expect(store.find(id, "alice")).toBeNull();
    });

    it("drop the least recently used one when there are more than 1,000", () => {
        const store = createConversationStore();
        const oldest = store.start("alice");
        const second = store.start("alice");
        store.find(oldest.id, "alice");
        for (let i = 0; i < 999; i++) store.start("bob");

        expect(store.find(oldest.id, "alice")).not.toBeNull();
        expect(store.find(second.id, "alice")).toBeNull();
    });
});
