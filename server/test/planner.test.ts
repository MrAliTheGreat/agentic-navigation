import { afterEach, describe, expect, it, vi } from "vitest";
import { newConversation } from "../src/ai/conversations";
import type { ToolCall } from "../src/ai/model";
import { planTrip, systemPrompt } from "../src/ai/planner";
import { toolDefinitions } from "../src/ai/tools";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import { createScriptedModel } from "./helpers/scripted-model";

const downtown = { lat: 47.5615, lng: -52.712 };

// Runs one request with a planned model and fake maps.
function setUp(steps: (ToolCall[] | Error)[], faults: FakeFaults = {}) {
    const { model, requests } = createScriptedModel(steps);
    const maps = createFakeMapsProvider(faults);
    const conversation = newConversation("alice");
    const plan = (message: string) => planTrip({ message, origin: downtown, utcOffsetMin: -210, conversation }, model, maps);
    // What the tools answered in the step before the given request.
    const resultsBefore = (request: number) => {
        const last: any = requests[request].messages.at(-1);
        return last.results.map((result: any) => result.result);
    };
    return { plan, requests, resultsBefore };
}

const findMall = { name: "geocode_place", args: { query: "Avalon Mall" } };
const findGas = { name: "search_nearby_places", args: { query: "gas", type: "gas_station" } };
const route = (...stop_refs: string[]) => ({ name: "compute_route", args: { stop_refs, keep_order: false } });
const save = (more = {}) => ({ name: "save_trip", args: { route_ref: "route:r1", ...more } });

afterEach(() => {
    vi.useRealTimers();
});

describe("planTrip", () => {
    it("plans a trip in several steps and schedules it", async () => {
        const { plan, resultsBefore } = setUp([[findMall, findGas], [route("place:p4", "place:p1")], [save({ arrive_within_minutes: 60, unverified: ["quiet"] })]]);

        const reply: any = await plan("Avalon Mall, stop for gas, be there within an hour");

        expect(reply.kind).toBe("proposal");
        expect(reply.trip.stops.map((stop: any) => stop.types[0])).toEqual(["gas_station", "shopping_mall"]);
        expect(reply.schedule).toMatchObject({ minutesLate: 0, deadline: expect.any(Date) });
        expect(reply.unverified).toEqual(["quiet"]);
        // Both searches ran in the first step: three malls (p1 to p3), then the gas stations.
        expect(resultsBefore(1)).toHaveLength(2);
    });

    it("asks the user, then goes on with their answer in the same conversation", async () => {
        const ask = { name: "ask_user", args: { question: "Which mall?", option_refs: ["place:p1", "place:p2"] } };
        const { plan, requests, resultsBefore } = setUp([[{ name: "geocode_place", args: { query: "mall" } }], [ask], [route("place:p1")], [save()]]);

        const first: any = await plan("Take me to the mall");
        expect(first).toMatchObject({ kind: "clarify", question: "Which mall?" });
        expect(first.options.map((option: any) => option.ref)).toEqual(["place:p1", "place:p2"]);

        const second: any = await plan("The first one");
        expect(second.trip.stops[0].id).toBe(first.options[0].place.id);
        expect(requests[2].messages.map((message) => message.role)).toEqual(["user", "model", "tools", "model", "tools", "user"]);
        expect(resultsBefore(3)[0]).toHaveProperty("route_ref", "route:r1");
    });

    it("recovers when a tool fails", async () => {
        const { plan, resultsBefore } = setUp([[findMall], [findMall], [route("place:p1")], [save()]], { searchPlaces: { kind: "bad_response", times: 1 } });
        expect(await plan("Avalon Mall")).toMatchObject({ kind: "proposal" });
        expect(resultsBefore(1)).toEqual([{ error: "The maps service isn't working right now." }]);
    });

    it("refuses a place the model made up, and lets it correct itself", async () => {
        const { plan, resultsBefore } = setUp([[route("place:p9")], [findMall], [route("place:p1")], [save()]]);
        const reply: any = await plan("Avalon Mall");
        expect(resultsBefore(1)[0].error).toContain('Unknown place ref "place:p9"');
        expect(reply.trip.stops.map((stop: any) => stop.name)).toEqual(["Avalon Mall"]);
    });

    it("falls back when the model fails", async () => {
        const { plan } = setUp([[findMall], new Error("Too slow")]);
        expect(await plan("Avalon Mall")).toEqual({ kind: "fallback", reason: "Too slow" });
    });

    it("falls back after 8 steps, or when the model asks for too much at once", async () => {
        const endless = setUp(Array(20).fill([findMall]));
        expect(await endless.plan("Avalon Mall")).toMatchObject({ kind: "fallback" });
        expect(endless.requests).toHaveLength(8);

        const greedy = setUp([Array(7).fill(findMall)]);
        expect(await greedy.plan("Avalon Mall")).toMatchObject({ kind: "fallback", reason: expect.stringContaining("7 tool calls") });
    });

    it("stops after 25 seconds, and never gives the model longer than what is left", async () => {
        vi.useFakeTimers();
        const timeouts: number[] = [];
        const slow = {
            name: "slow",
            generate: async ({ timeoutMs }: { timeoutMs: number }) => {
                timeouts.push(timeoutMs);
                vi.advanceTimersByTime(9_000);
                return { toolCalls: [findMall], raw: null, usage: { tokensIn: 0, tokensOut: 0 } };
            },
        };
        const request = { message: "Avalon Mall", origin: downtown, utcOffsetMin: 0, conversation: newConversation("alice") };
        expect(await planTrip(request, slow, createFakeMapsProvider())).toMatchObject({ kind: "fallback" });
        expect(timeouts).toEqual([10_000, 10_000, 7_000]);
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
