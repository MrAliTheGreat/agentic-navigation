import path from "node:path";
import { newConversation } from "../src/ai/conversations";
import type { ModelAdapter, ModelResponse, ToolCall } from "../src/ai/model";
import { type PlannerReply, type Trace, planTrip } from "../src/ai/planner";
import { createFakeMapsProvider } from "../src/maps/fake";
import { type EvalCase, NOW, UTC_OFFSET_MIN } from "./cases";

const DOWNTOWN = { lat: 47.5615, lng: -52.712 };

export type CaseResult = {
    name: string;
    adversarial: boolean;
    expected: string;
    actual: string;
    passed: boolean;
    askedRight: boolean;
    traces: Trace[];
};

export async function runCase(evalCase: EvalCase, model: ModelAdapter): Promise<CaseResult> {
    const conversation = newConversation("eval");
    const origin = evalCase.withoutLocation ? null : DOWNTOWN;
    const maps = createFakeMapsProvider(evalCase.faults);
    const caseModel = evalCase.modelTimesOut ? impatientModel(model) : model;

    const replies: PlannerReply[] = [];
    const traces: Trace[] = [];
    for (const message of evalCase.messages) {
        const request = { message, origin, utcOffsetMin: UTC_OFFSET_MIN, conversation, currentTrip: evalCase.currentTrip, now: NOW };
        const { reply, trace } = await planTrip(request, caseModel, maps);
        replies.push(reply);
        traces.push(trace);
    }

    const toolNames = traces.flatMap((trace) => trace.toolCalls.map((call) => call.name));
    return {
        name: evalCase.name,
        adversarial: evalCase.adversarial ?? false,
        expected: evalCase.expected,
        actual: replies.map(describeReply).join(". Then: "),
        passed: evalCase.passed(replies, toolNames),
        askedRight: evalCase.asks === (replies[0].kind === "clarify"),
        traces,
    };
}

function impatientModel(model: ModelAdapter): ModelAdapter {
    return { name: model.name, generate: (request) => model.generate({ ...request, timeoutMs: 1 }) };
}

function describeReply(reply: PlannerReply) {
    if (reply.kind === "fallback") return `Fell back: ${reply.reason}`;
    if (reply.kind === "clarify") {
        const options = reply.options.map(({ place }) => place.name).join(", ") || "no options";
        return `Asked "${reply.question}" (${options})`;
    }
    const { deadline, minutesLate } = reply.schedule;
    const stops = reply.trip.stops.map((stop) => stop.name).join(" → ");
    const lateness = deadline ? `, ${minutesLate} min late` : "";
    const unverified = reply.unverified.length > 0 ? ` (couldn't confirm: ${reply.unverified.join(", ")})` : "";
    return `Proposed ${stops}${lateness}${unverified}`;
}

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
    const answersLeft = [...answers];
    return {
        name,
        async generate() {
            const answer = answersLeft.shift();
            if (!answer) throw new Error("The recording ran out of answers");
            if ("error" in answer) throw new Error(answer.error);
            return { toolCalls: answer.toolCalls, raw: answer.toolCalls, usage: answer.usage };
        },
    };
}
