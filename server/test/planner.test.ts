import { afterEach, describe, expect, it, vi } from "vitest";
import { newConversation } from "../src/ai/conversations";
import type { ToolCall } from "../src/ai/model";
import { planTrip } from "../src/ai/planner";
import { systemPrompt } from "../src/ai/prompt";
import { toolDefinitions } from "../src/ai/tools";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import { createScriptedModel, downtown } from "./helpers";

// Runs one request with a planned model and fake maps.
function setUp(steps: (ToolCall[] | Error)[], faults: FakeFaults = {}) {
    const { model, requests } = createScriptedModel(steps);
    const maps = createFakeMapsProvider(faults);
    const conversation = newConversation("alice");
    const planWithTrace = (message: string) => planTrip({ message, origin: downtown, utcOffsetMin: -210, conversation }, model, maps);
    const plan = async (message: string) => (await planWithTrace(message)).reply;
    // What the tools answered in the step before the given request.
    const resultsBefore = (request: number) => {
        const last: any = requests[request].messages.at(-1);
        return last.results.map((result: any) => result.result);
    };
    return { plan, planWithTrace, requests, resultsBefore };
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

    it("changes a trip the user is on, giving the model its stops and deadline as data", async () => {
        const stop = (id: string, minutes: number) => ({ id, name: id, address: null, location: downtown, types: [], description: null, accessibleParking: null, minutes });
        const findPharmacy = { name: "search_nearby_places", args: { query: "pharmacy", near_place_ref: "place:p1" } };
        const sameOrder = { name: "compute_route", args: { stop_refs: ["place:p1", "place:p3", "place:p2"], keep_order: true } };
        const { model, requests } = createScriptedModel([[findPharmacy], [sameOrder], [save({ arrive_by: "16:30" })]]);
        vi.useFakeTimers({ now: new Date("2026-12-21T18:00:00Z") });

        const { reply }: any = await planTrip(
            {
                message: "Add a pharmacy after the gas station, but keep my deadline",
                origin: downtown,
                utcOffsetMin: -210,
                conversation: newConversation("alice"),
                currentTrip: { stops: [stop("Gas", 5), stop("Mall", 0)], deadline: new Date("2026-12-21T20:00:00Z") },
            },
            model,
            createFakeMapsProvider(),
        );

        const { text } = requests[0].messages[0] as { text: string };
        expect(JSON.parse(text.split("My current trip: ")[1])).toEqual({
            stops_in_order: [
                { ref: "place:p1", name: "Gas", minutes: 5 },
                { ref: "place:p2", name: "Mall", minutes: 0 },
            ],
            arrive_by: "16:30",
        });
        // Place names come from outside, so they stay out of the model's instructions.
        expect(requests[0].system).not.toContain("Gas");
        // The model gave no minutes, so the old stops keep theirs and the new one gets typical ones.
        expect(reply.trip.stops.map((stop: any) => [stop.name, stop.minutes])).toEqual([["Gas", 5], ["Water Street Pharmacy", 10], ["Mall", 0]]);
        expect(reply.schedule.deadline).toEqual(new Date("2026-12-21T20:00:00Z"));
    });

    it("keeps track of the tools, tokens and cost of a request, also when it fails", async () => {
        const { planWithTrace } = setUp([[findMall], [route("place:p99")], new Error("Gemini is down")]);

        const { reply, trace } = await planWithTrace("Avalon Mall");

        expect(reply).toEqual({ kind: "fallback", reason: "Gemini is down" });
        expect(trace).toEqual({
            promptVersion: "planner.v1",
            model: "scripted",
            outcome: "fallback",
            fallbackReason: "Gemini is down",
            toolCalls: [
                { name: "geocode_place", outcome: "ok" },
                { name: "compute_route", outcome: "invalid" },
            ],
            tokensIn: 200,
            tokensOut: 40,
            costUsd: expect.closeTo(0.0002),
            latencyMs: expect.any(Number),
        });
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

    it("asks for a missing starting point right away, then plans in the same conversation", async () => {
        const { model, requests } = createScriptedModel([[findMall], [route("place:p1")], [route("place:p1")], [save()]]);
        const conversation = newConversation("alice");
        const plan = async (message: string, origin: typeof downtown | null) =>
            (await planTrip({ message, origin, utcOffsetMin: -210, conversation }, model, createFakeMapsProvider())).reply;

        const question = "Where are you starting from?";
        expect(await plan("Take me to the Avalon Mall", null)).toEqual({ kind: "clarify", question, options: [] });
        expect(requests).toHaveLength(2);

        expect((await plan("My starting point is set now.", downtown)).kind).toBe("proposal");
        expect(requests[2].messages.at(-2)).toMatchObject({ results: [{ result: { status: "shown to the user", question } }] });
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
                return { toolCalls: [findMall], raw: null, usage: { tokensIn: 0, tokensOut: 0, costUsd: 0 } };
            },
        };
        const request = { message: "Avalon Mall", origin: downtown, utcOffsetMin: 0, conversation: newConversation("alice") };
        const { reply, trace } = await planTrip(request, slow, createFakeMapsProvider());
        expect(reply.kind).toBe("fallback");
        expect(trace.latencyMs).toBe(27_000);
        expect(timeouts).toEqual([10_000, 10_000, 7_000]);
    });
});

describe("planner prompt", () => {
    it("explains every tool, and says whether the starting point is known", () => {
        const prompt = systemPrompt({ hasOrigin: true, changesTrip: true });
        for (const tool of toolDefinitions) expect(prompt).toContain(`\`${tool.name}\``);
        expect(prompt).toContain("starting point is known");
        expect(systemPrompt({ hasOrigin: false, changesTrip: false })).toContain("starting point is unknown");
    });

    it("names only tools and arguments that exist", () => {
        const real = JSON.stringify(toolDefinitions) + "accessible_parking";
        const mentioned = [...systemPrompt({ hasOrigin: true, changesTrip: true }).matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
        for (const name of mentioned) expect(real).toContain(name);
    });
});
