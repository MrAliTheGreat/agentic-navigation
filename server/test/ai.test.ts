import { afterEach, describe, expect, it, vi } from "vitest";
import { createConversationStore, createEvidence } from "../src/ai/conversations";
import { ModelError, type ModelRequest, createScriptedModel } from "../src/ai/model";
import { systemPrompt } from "../src/ai/planner";
import { type ToolContext, runTool, toolDefinitions } from "../src/ai/tools";
import { checkedMapsProvider } from "../src/maps/checked";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";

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

describe("tools", () => {
    const downtown = { lat: 47.5615, lng: -52.712 };

    function newContext(faults: FakeFaults = {}, origin: ToolContext["origin"] = downtown): ToolContext {
        return { maps: checkedMapsProvider(createFakeMapsProvider(faults)), evidence: createEvidence(), origin };
    }

    const run = (context: ToolContext, name: string, args: unknown) => runTool({ id: "call_1", name, args }, context);

    // Finds the first match and returns its ref.
    async function find(context: ToolContext, query: string): Promise<string> {
        const outcome: any = await run(context, "geocode_place", { query });
        return outcome.result.places[0].ref;
    }

    it("offers exactly six tools, each with a schema that refuses extra arguments", () => {
        expect(toolDefinitions.map((tool) => tool.name)).toEqual([
            "geocode_place",
            "search_nearby_places",
            "compute_route",
            "estimate_stop_duration",
            "ask_user",
            "save_trip",
        ]);
        for (const tool of toolDefinitions) {
            expect(tool.parameters).toMatchObject({ type: "object", additionalProperties: false });
        }
    });

    it("shows the model refs and names, never coordinates", async () => {
        const outcome: any = await run(newContext(), "search_nearby_places", { query: "mall", type: "shopping_mall" });
        expect(outcome.result.places[0]).toMatchObject({ ref: "place:p1", name: expect.any(String) });
        expect(JSON.stringify(outcome)).not.toMatch(/lat|lng|47\.|-52\./);
    });

    it("refuses a tool that isn't on the list", async () => {
        for (const name of ["run_sql", "fetch_url", "constructor", "__proto__", ""]) {
            expect(await run(newContext(), name, {})).toMatchObject({ kind: "invalid", message: expect.stringContaining("There is no tool") });
        }
    });

    it("refuses bad arguments and says what is wrong", async () => {
        const context = newContext();
        const ref = await find(context, "Avalon Mall");
        const bad: [string, unknown, string][] = [
            ["geocode_place", {}, "query"],
            ["geocode_place", "Avalon Mall", "query"],
            ["geocode_place", { query: "mall", lat: 47.5 }, "lat"],
            ["search_nearby_places", { query: "x", type: "spaceport" }, "type"],
            ["compute_route", { stop_refs: [], keep_order: true }, "stop_refs"],
            ["compute_route", { stop_refs: Array(12).fill(ref), keep_order: true }, "stop_refs"],
            ["save_trip", { route_ref: "route:r1", arrive_by: "25:00" }, "arrive_by"],
            ["save_trip", { route_ref: "route:r1", arrive_by: "16:30", arrive_within_minutes: 20 }, "not both"],
        ];
        for (const [name, args, problem] of bad) {
            expect(await run(context, name, args)).toMatchObject({ kind: "invalid", message: expect.stringContaining(problem) });
        }
    });

    it("refuses refs that no tool returned", async () => {
        const context = newContext();
        const bad: [string, unknown][] = [
            ["compute_route", { stop_refs: ["place:p7"], keep_order: false }],
            ["search_nearby_places", { query: "gas", near_place_ref: "place:p7" }],
            ["ask_user", { question: "Which one?", option_refs: ["place:p7"] }],
            ["save_trip", { route_ref: "route:r7" }],
        ];
        for (const [name, args] of bad) {
            expect(await run(context, name, args)).toMatchObject({ kind: "invalid", message: expect.stringMatching(/^Unknown (place|route) ref/) });
        }
    });

    it("computes a route in the best order, or in the user's order when asked", async () => {
        const context = newContext();
        const far = await find(context, "Topsail Pharmacy");
        const near = await find(context, "Harbourside Fuel");
        const mall = await find(context, "Avalon Mall");

        const best: any = await run(context, "compute_route", { stop_refs: [far, near, mall], keep_order: false });
        const fixed: any = await run(context, "compute_route", { stop_refs: [far, near, mall], keep_order: true });

        expect(best.result.stops_in_order.map((stop: any) => stop.ref)).toEqual([near, far, mall]);
        expect(fixed.result.stops_in_order.map((stop: any) => stop.ref)).toEqual([far, near, mall]);
        expect(context.evidence.getRoute(best.result.route_ref)?.stopRefs).toEqual([near, far, mall]);
    });

    it("passes a question and a finished plan on, and ignores null for optional arguments", async () => {
        const context = newContext();
        const mall = await find(context, "Avalon Mall");
        await run(context, "compute_route", { stop_refs: [mall], keep_order: false });

        expect(await run(context, "ask_user", { question: "This one?", option_refs: [mall] })).toMatchObject({
            kind: "ask",
            options: [{ ref: mall, place: { name: "Avalon Mall" } }],
        });
        expect(await run(context, "save_trip", { route_ref: "route:r1", arrive_by: "16:30", arrive_within_minutes: null })).toMatchObject({
            kind: "save",
            request: { route_ref: "route:r1", arrive_by: "16:30", unverified: [] },
        });
        expect(await run(context, "save_trip", { route_ref: "route:r1", stop_minutes: [{ place_ref: "place:p9", minutes: 5 }] })).toMatchObject({
            kind: "invalid",
        });
    });

    it("labels stop durations as estimates", async () => {
        expect(await run(newContext(), "estimate_stop_duration", { type: "gas_station" })).toEqual({
            kind: "ok",
            result: { minutes: 5, source: "fixed estimate, not real data" },
        });
    });

    it("reports a maps failure without the provider's own error text", async () => {
        const context = newContext({ searchPlaces: { kind: "error", calls: "all" }, computeRoute: { kind: "malformed", calls: "all" } });
        context.evidence.addPlace({ id: "x", name: "X", address: null, location: downtown, types: [], description: null, accessibleParking: null });
        const failed = { kind: "failed", message: "The maps service isn't working right now." };
        expect(await run(context, "geocode_place", { query: "mall" })).toEqual(failed);
        expect(await run(context, "compute_route", { stop_refs: ["place:p1"], keep_order: false })).toEqual(failed);
    });

    it("says the starting point is missing instead of guessing one", async () => {
        const context = newContext({}, null);
        const mall = await find(context, "Avalon Mall");
        for (const [name, args] of [
            ["search_nearby_places", { query: "gas" }],
            ["compute_route", { stop_refs: [mall], keep_order: false }],
        ] as const) {
            expect(await run(context, name, args)).toMatchObject({ kind: "failed", message: expect.stringContaining("starting point") });
        }
    });
});

describe("planner prompt", () => {
    it("explains every tool, and says whether the starting point is known", () => {
        const prompt = systemPrompt({ hasOrigin: true });
        for (const tool of toolDefinitions) expect(prompt).toContain(`\`${tool.name}\``);
        expect(prompt).toContain("starting point is known");
        expect(systemPrompt({ hasOrigin: false })).toContain("starting point is unknown");
    });

    it("names only tools and arguments that exist", () => {
        const real = JSON.stringify(toolDefinitions) + "accessible_parking";
        const mentioned = [...systemPrompt({ hasOrigin: true }).matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
        for (const name of mentioned) expect(real).toContain(name);
    });
});
