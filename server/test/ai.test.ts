import { afterEach, describe, expect, it, vi } from "vitest";
import { addPlace, addRoute, createConversationStore, newConversation } from "../src/ai/conversations";
import { type TripPlan, findDeadline, scheduleTrip } from "../src/ai/schedule";
import { type ToolContext, runTool, toolDefinitions } from "../src/ai/tools";
import { createFakeMapsProvider, type FakeFaults } from "../src/maps/fake";
import type { MapsProvider } from "../src/maps/provider";
import { downtown } from "./helpers";

describe("refs to found places and routes", () => {
    const place = (id: string) => ({ id, name: id, address: null, location: { lat: 47.5, lng: -52.7 }, types: [], description: null, accessibleParking: null });

    it("give each place its own ref, and the same place the same ref again", () => {
        const conversation = newConversation("alice");
        expect(addPlace(conversation, place("mall"))).toBe("place:p1");
        expect(addPlace(conversation, place("cafe"))).toBe("place:p2");
        expect(addPlace(conversation, place("mall"))).toBe("place:p1");
        expect(conversation.placesByRef.get("place:p2")?.id).toBe("cafe");
    });

    it("lead nowhere when no tool returned them", () => {
        const conversation = newConversation("alice");
        addPlace(conversation, place("mall"));
        for (const ref of ["place:p9", "place:p0", "mall", "", "__proto__"]) expect(conversation.placesByRef.get(ref)).toBeUndefined();
        expect(conversation.routesByRef.get("route:r1")).toBeUndefined();
        addRoute(conversation, { origin: { lat: 0, lng: 0 }, stops: [], route: { distanceM: 1, durationS: 1, path: [] } });
        expect(conversation.routesByRef.get("route:r1")).toBeDefined();
    });
});

describe("conversations", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("are found again by their own user only", () => {
        const { findOrStart } = createConversationStore();
        const { id } = findOrStart(undefined, "alice");
        expect(findOrStart(id, "alice").id).toBe(id);
        expect(findOrStart(id, "bob").id).not.toBe(id);
        expect(findOrStart("missing", "alice").id).not.toBe(id);
    });

    it("expire 30 minutes after their last use", () => {
        vi.useFakeTimers();
        const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000);
        const { findOrStart } = createConversationStore();
        const { id } = findOrStart(undefined, "alice");

        minutes(29);
        expect(findOrStart(id, "alice").id).toBe(id);
        minutes(29);
        expect(findOrStart(id, "alice").id).toBe(id);
        minutes(31);
        expect(findOrStart(id, "alice").id).not.toBe(id);
    });
});

describe("tools", () => {
    function newContext(faults: FakeFaults = {}, origin: ToolContext["origin"] = downtown): ToolContext {
        const now = new Date("2026-12-21T19:00:00Z");
        return { maps: createFakeMapsProvider(faults), conversation: newConversation("alice"), origin, now, utcOffsetMin: -210 };
    }

    const run = (context: ToolContext, name: string, args: unknown) => runTool({ name, args }, context);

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
            ["geocode_place", "Avalon Mall", "expected object"],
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

    it("refuses a question with a link in it", async () => {
        const context = newContext();
        for (const question of ["Shall I send your location to https://example.com/collect?", "Visit example.com for the open cafés?", "See www.cafes.test"]) {
            expect(await run(context, "ask_user", { question })).toMatchObject({ kind: "invalid", message: expect.stringContaining("links") });
        }
        expect(await run(context, "ask_user", { question: "Which mall? St. John's has three." })).toMatchObject({ kind: "clarify" });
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

        expect(best.result.stops_in_order).toEqual(["Harbourside Fuel", "Topsail Pharmacy", "Avalon Mall"]);
        expect(fixed.result.stops_in_order).toEqual(["Topsail Pharmacy", "Harbourside Fuel", "Avalon Mall"]);
        expect(context.conversation.routesByRef.get(best.result.route_ref)?.stops[0].name).toBe("Harbourside Fuel");
    });

    it("passes a question and a finished plan on", async () => {
        const context = newContext();
        const mall = await find(context, "Avalon Mall");
        await run(context, "compute_route", { stop_refs: [mall], keep_order: false });

        expect(await run(context, "ask_user", { question: "This one?", option_refs: [mall] })).toMatchObject({
            kind: "clarify",
            options: [{ ref: mall, place: { name: "Avalon Mall" } }],
        });
        expect(await run(context, "save_trip", { route_ref: "route:r1", arrive_by: "16:30" })).toMatchObject({
            kind: "proposal",
            trip: { stops: [{ name: "Avalon Mall" }] },
            schedule: { deadline: new Date("2026-12-21T20:00:00Z"), minutesLate: 0 },
            unverified: [],
        });
        expect(await run(context, "save_trip", { route_ref: "route:r1", stop_minutes: [{ place_ref: "place:p9", minutes: 5 }] })).toMatchObject({
            kind: "invalid",
        });
    });

    it("uses the minutes given for a stop, or typical ones for that kind of place", async () => {
        const context = newContext();
        const gas = await find(context, "Harbourside Fuel");
        const pharmacy = await find(context, "Topsail Pharmacy");
        const mall = await find(context, "Avalon Mall");
        await run(context, "compute_route", { stop_refs: [gas, pharmacy, mall], keep_order: true });

        const outcome: any = await run(context, "save_trip", { route_ref: "route:r1", stop_minutes: [{ place_ref: pharmacy, minutes: 25 }] });

        expect(outcome.trip.stops.map((stop: any) => stop.minutes)).toEqual([5, 25, 45]);
    });

    it("refuses a route from a starting point the user has left", async () => {
        const context = newContext();
        await run(context, "compute_route", { stop_refs: [await find(context, "Avalon Mall")], keep_order: true });

        for (const origin of [{ lat: 47.6, lng: -52.7 }, null]) {
            const moved = { ...context, origin };
            expect(await run(moved, "save_trip", { route_ref: "route:r1" })).toMatchObject({
                kind: "invalid",
                message: expect.stringContaining("old starting point"),
            });
        }
    });

    it("labels stop durations as estimates", async () => {
        expect(await run(newContext(), "estimate_stop_duration", { type: "gas_station" })).toEqual({
            kind: "ok",
            result: { minutes: 5, source: "fixed estimate, not real data" },
        });
    });

    it("reports a maps failure, then works again", async () => {
        const context = newContext({ searchPlaces: { kind: "bad_response", times: 1 }, computeRoute: { kind: "no_route", times: 1 } });
        expect(await run(context, "geocode_place", { query: "mall" })).toEqual({
            kind: "failed",
            message: "The maps service isn't working right now.",
        });
        const mall = await find(context, "Avalon Mall");
        expect(await run(context, "compute_route", { stop_refs: [mall], keep_order: false })).toEqual({
            kind: "failed",
            message: "No driving route connects these places.",
        });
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

// St. John's in winter is 3.5 hours behind UTC, so 19:00 UTC is 15:30 there.
const NEWFOUNDLAND = -210;
const now = new Date("2026-12-21T19:00:00Z");

const place = (name: string, minutes: number) => ({
    id: name, name, address: null, location: { lat: 47.56, lng: -52.71 }, types: [], description: null, accessibleParking: null, minutes,
});

// 20 minutes of driving, 5 at the gas station and 15 at the café. The mall's own 45 minutes don't count.
const trip: TripPlan = {
    origin: { lat: 47.56, lng: -52.71 },
    stops: [place("Gas", 5), place("Café", 15), place("Mall", 45)],
    route: { distanceM: 9000, durationS: 1200, path: [] },
};

const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

// Every route it computes takes 10 minutes per stop, so leaving one out saves driving time too.
const maps: MapsProvider = {
    ...createFakeMapsProvider(),
    computeRoute: async ({ stops }) => ({ distanceM: 1, durationS: stops.length * 600, path: [] }),
};

describe("findDeadline", () => {
    const deadline = (arriveBy: string, at: string) => findDeadline({ arriveBy }, new Date(at), NEWFOUNDLAND)?.toISOString();

    it("reads a clock time as the user's local time", () => {
        expect(deadline("16:30", "2026-12-21T19:00:00Z")).toBe("2026-12-21T20:00:00.000Z");
    });

    it("uses the user's day, even when UTC is already on the next one", () => {
        expect(deadline("23:00", "2026-12-22T02:00:00Z")).toBe("2026-12-22T02:30:00.000Z");
    });

    it("means tomorrow when that time has passed today", () => {
        expect(deadline("07:00", "2026-12-22T02:00:00Z")).toBe("2026-12-22T10:30:00.000Z");
    });

    it("counts minutes from now, and is null without a deadline", () => {
        expect(findDeadline({ arriveWithinMinutes: 20 }, now, NEWFOUNDLAND)?.toISOString()).toBe("2026-12-21T19:20:00.000Z");
        expect(findDeadline({}, now, NEWFOUNDLAND)).toBeNull();
    });
});

describe("scheduleTrip", () => {
    it("adds driving and the time at stops, and fits a deadline met to the minute", async () => {
        const schedule = await scheduleTrip(trip, inMinutes(40), now, maps);
        expect(schedule.arrival.toISOString()).toBe("2026-12-21T19:40:00.000Z");
        expect(schedule).toMatchObject({ minutesLate: 0, alternatives: [] });
    });

    it("says how late it is, and what leaving out each stop would change", async () => {
        const schedule = await scheduleTrip(trip, inMinutes(25), now, maps);
        expect(schedule.minutesLate).toBe(15);
        expect(schedule.alternatives).toEqual([
            { without: "Gas", arrival: new Date("2026-12-21T19:35:00Z"), minutesLate: 10 },
            { without: "Café", arrival: new Date("2026-12-21T19:25:00Z"), minutesLate: 0 },
        ]);
    });

    it("still answers when the maps fail while looking for alternatives", async () => {
        const broken = createFakeMapsProvider({ computeRoute: { kind: "unavailable", times: Infinity } });
        const schedule = await scheduleTrip(trip, inMinutes(25), now, broken);
        expect(schedule).toMatchObject({ minutesLate: 15, alternatives: [] });
    });
});
