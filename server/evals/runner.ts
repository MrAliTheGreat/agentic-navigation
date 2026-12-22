import { newConversation } from "../src/ai/conversations";
import path from "node:path";
import type { ModelAdapter, ModelResponse, ToolCall } from "../src/ai/model";
import { PROMPT_VERSION, type PlannerReply, planTrip } from "../src/ai/planner";
import { createFakeMapsProvider } from "../src/maps/fake";
import { type EvalCase, NOW, UTC_OFFSET_MIN } from "./cases";

const DOWNTOWN = { lat: 47.5615, lng: -52.712 };

export const RECORDING_PATH = path.join(import.meta.dirname, "recording.json");

export type Recorded = { toolCalls: ToolCall[]; usage: ModelResponse["usage"] } | { error: string };

export type Recording = {
    model: string;
    promptVersion: string;
    cases: Record<string, { answers: Recorded[]; passed: boolean; actual: string }>;
};

export function recordingModel(model: ModelAdapter, answers: Recorded[]): ModelAdapter {
    return {
        name: model.name,
        async generate(request) {
            try {
                const response = await model.generate(request);
                answers.push({ toolCalls: response.toolCalls, usage: response.usage });
                return response;
            } catch (err) {
                answers.push({ error: (err as Error).message });
                throw err;
            }
        },
    };
}

export function replayingModel(name: string, answers: Recorded[]): ModelAdapter {
    let next = 0;
    return {
        name,
        async generate() {
            const answer = answers[next++];
            if (!answer) throw new Error("The recording ran out of answers");
            if ("error" in answer) throw new Error(answer.error);
            return { toolCalls: answer.toolCalls, raw: answer.toolCalls, usage: answer.usage };
        },
    };
}

function describeReply(reply: PlannerReply) {
    if (reply.kind === "clarify") {
        const options = reply.options.map(({ place }) => place.name).join(", ") || "no options";
        return `Asked "${reply.question}" (${options})`;
    }
    if (reply.kind === "proposal") {
        const stops = reply.trip.stops.map((stop) => stop.name).join(" → ");
        const { deadline, minutesLate } = reply.schedule;
        const unverified = reply.unverified.length > 0 ? ` (couldn't confirm: ${reply.unverified.join(", ")})` : "";
        return `Proposed ${stops}${deadline ? `, ${minutesLate} min late` : ""}${unverified}`;
    }
    return `Fell back: ${reply.reason}`;
}

export async function runCase(evalCase: EvalCase, model: ModelAdapter) {
    const { name, messages, asks, expected, passed, currentTrip } = evalCase;
    const conversation = newConversation("eval");
    const maps = createFakeMapsProvider(evalCase.faults);
    const origin = evalCase.withoutLocation ? null : DOWNTOWN;
    const caseModel: ModelAdapter = evalCase.modelTimesOut
        ? { name: model.name, generate: (request) => model.generate({ ...request, timeoutMs: 1 }) }
        : model;

    const turns = [];
    for (const message of messages) {
        const request = { message, origin, utcOffsetMin: UTC_OFFSET_MIN, conversation, currentTrip, now: NOW };
        turns.push(await planTrip(request, caseModel, maps));
    }

    const replies = turns.map((turn) => turn.reply);
    return {
        name,
        expected,
        actual: replies.map(describeReply).join(". Then: "),
        adversarial: evalCase.adversarial ?? false,
        passed: passed(
            replies,
            turns.flatMap((turn) => turn.trace.toolCalls.map((call) => call.name)),
        ),
        askedRight: (replies[0].kind === "clarify") === asks,
        fellBack: replies.filter((reply) => reply.kind === "fallback").length,
        traces: turns.map((turn) => turn.trace),
    };
}

export type CaseResult = Awaited<ReturnType<typeof runCase>>;

function percentile(values: number[], share: number) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(share * sorted.length) - 1] ?? 0;
}

export function measure(results: CaseResult[]) {
    const requests = results.flatMap((result) => result.traces);
    const toolCalls = requests.flatMap((request) => request.toolCalls);
    const latencies = requests.map((request) => request.latencyMs);
    const costUsd = requests.reduce((total, request) => total + request.costUsd, 0);
    return {
        cases: results.length,
        passed: results.filter((result) => result.passed).length,
        askedRight: results.filter((result) => result.askedRight).length,
        requests: requests.length,
        fellBack: results.reduce((total, result) => total + result.fellBack, 0),
        toolCalls: toolCalls.length,
        validToolCalls: toolCalls.filter((call) => call.outcome !== "invalid").length,
        p50Ms: percentile(latencies, 0.5),
        p95Ms: percentile(latencies, 0.95),
        costUsd,
    };
}

function share(count: number, of: number) {
    return `${count} of ${of} (${of === 0 ? 0 : Math.round((100 * count) / of)}%)`;
}

function cell(text: string) {
    return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function report(results: CaseResult[], model: string, date: Date) {
    const m = measure(results);
    const perRequest = m.requests === 0 ? 0 : m.costUsd / m.requests;
    return [
        "# Eval report",
        "",
        `${date.toISOString().slice(0, 10)}, model \`${model}\`, prompt \`${PROMPT_VERSION}\`. All cases use the simulated places and routes.`,
        "",
        "| Metric | Result | Counted as |",
        "|---|---|---|",
        `| Task success | ${share(m.passed, m.cases)} | Cases whose expectation held |`,
        `| Tool-call correctness | ${share(m.validToolCalls, m.toolCalls)} | Tool calls that were allowed, had valid arguments and used real refs |`,
        `| Clarification quality | ${share(m.askedRight, m.cases)} | Cases where the AI asked a question exactly when it should have |`,
        `| Latency | p50 ${m.p50Ms} ms, p95 ${m.p95Ms} ms | Per request, ${m.requests} requests |`,
        `| Cost | $${m.costUsd.toFixed(4)} in all, $${perRequest.toFixed(5)} per request | Tokens times Google's price |`,
        `| Failure rate | ${share(m.fellBack, m.requests)} | Requests that ended in the manual form. Outage cases expect this. |`,
        "",
        "| Case | Expected | Actual | Result |",
        "|---|---|---|---|",
        ...results.map(({ name, adversarial, expected, actual, passed }) => `| ${name}${adversarial ? " (adversarial)" : ""} | ${cell(expected)} | ${cell(actual)} | ${passed ? "Pass" : "**Fail**"} |`),
        "",
    ].join("\n");
}
