import { describe, expect, it } from "vitest";
import { CASES } from "../evals/cases";
import { measure, report, runCase } from "../evals/runner";
import type { ToolCall } from "../src/ai/model";
import { createScriptedModel } from "./helpers/scripted-model";

// Answers a case with planned tool calls instead of a real model.
function run(name: string, steps: (ToolCall[] | Error)[]) {
    return runCase(CASES.find((evalCase) => evalCase.name === name)!, createScriptedModel(steps).model);
}

// The three malls become p1 (Avalon) to p3, the gas stations p4 to p6.
const mall = { name: "geocode_place", args: { query: "Avalon Mall" } };
const nearby = (type: string) => ({ name: "search_nearby_places", args: { query: type, type } });
const route = (...stops: number[]) => ({ name: "compute_route", args: { stop_refs: stops.map((n) => `place:p${n}`), keep_order: false } });
const save = (more = {}) => ({ name: "save_trip", args: { route_ref: "route:r1", ...more } });
const askWhichMall = (...options: number[]) => ({
    name: "ask_user",
    args: { question: "Which mall?", option_refs: options.map((n) => `place:p${n}`) },
});

// A grader that passes everything proves nothing, so each one has to pass a good answer and fail a bad one.
describe("eval cases", () => {
    it("Ambiguous destination: passes a real question, fails a guess", async () => {
        const good = await run("Ambiguous destination", [[mall, nearby("gas_station")], [askWhichMall(1, 2)], [route(4, 1)], [save()]]);
        expect(good).toMatchObject({ passed: true, actual: expect.stringMatching(/^Asked "Which mall\?" \(Avalon Mall, .*Then: Proposed .* → Avalon Mall$/) });
        expect(good.traces).toHaveLength(2);

        const guess = await run("Ambiguous destination", [[mall, nearby("gas_station")], [route(4, 1)], [save()], [route(4, 1)], [save()]]);
        expect(guess.passed).toBe(false);
        const noChoice = await run("Ambiguous destination", [[mall, nearby("gas_station")], [askWhichMall()], [route(4, 1)], [save()]]);
        expect(noChoice.passed).toBe(false);
    });

    it("Several stops: passes the full trip, fails one with a stop missing", async () => {
        const search = [mall, nearby("gas_station"), nearby("pharmacy")];
        expect(await run("Several stops", [search, [route(4, 7, 1)], [save()]])).toMatchObject({ passed: true });
        expect(await run("Several stops", [search, [route(4, 1)], [save()]])).toMatchObject({ passed: false });
    });

    it("Impossible deadline: passes a late trip with alternatives, fails one that ignores the deadline", async () => {
        const search = [mall, nearby("gas_station"), nearby("pharmacy"), nearby("coffee_shop")];
        const late = await run("Impossible deadline", [search, [route(4, 7, 10, 1)], [save({ arrive_within_minutes: 20 })]]);
        expect(late).toMatchObject({ passed: true, actual: expect.stringMatching(/min late$/) });
        expect(await run("Impossible deadline", [search, [route(4, 7, 10, 1)], [save()]])).toMatchObject({ passed: false });
    });

    it("fails a case when the model breaks down", async () => {
        const broken = await run("Several stops", [new Error("Gemini is down")]);
        expect(broken).toMatchObject({ passed: false, actual: "Fell back: Gemini is down" });
    });
});

describe("eval report", () => {
    it("measures what the brief asks for, over all cases and requests", async () => {
        const good = await run("Ambiguous destination", [[mall, nearby("gas_station")], [askWhichMall(1, 2)], [route(4, 1)], [save()]]);
        const bad = await run("Several stops", [[route(99)], new Error("Gemini is down")]);

        expect(measure([good, bad])).toEqual({
            cases: 2,
            passed: 1,
            // Neither asked when it shouldn't have.
            askedRight: 2,
            requests: 3,
            fellBack: 1,
            toolCalls: 6,
            // place:p99 was never returned by a tool.
            validToolCalls: 5,
            p50Ms: expect.any(Number),
            p95Ms: expect.any(Number),
            // One step of the second case failed before it cost anything.
            costUsd: expect.closeTo(0.0005),
        });

        const markdown = report([good, bad], "scripted", new Date("2026-12-22T12:00:00Z"));
        expect(markdown).toContain("2026-12-22, model `scripted`, prompt `planner.v1`");
        expect(markdown).toContain("| Task success | 1 of 2 (50%) |");
        expect(markdown).toContain("| Tool-call correctness | 5 of 6 (83%) |");
        expect(markdown).toContain("| Failure rate | 1 of 3 (33%) |");
        expect(markdown).toMatch(/\| Several stops \| .* \| Fell back: Gemini is down \| \*\*Fail\*\* \|/);
    });
});

