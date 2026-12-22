import { readFileSync } from "node:fs";
import path from "node:path";
import type { LatLng, MapsProvider, Place } from "../maps/provider";
import { type Conversation, addPlace } from "./conversations";
import type { ModelAdapter } from "./model";
import { type DraftTrip, type Schedule, type Stop, clockTime, scheduleTrip } from "./schedule";
import { type ToolOutcome, runTool, toolDefinitions } from "./tools";

// Any change to the prompt gets a new file and a new version, so every trace and eval result says which prompt made it.
export const PROMPT_VERSION = "planner.v1";

const PROMPT = readFileSync(path.join(import.meta.dirname, "prompts", `${PROMPT_VERSION}.md`), "utf8");

const CHANGE_TRIP = `The user is already on a trip and wants to change it. Their message ends with that trip as data.
Plan the whole trip again with the change. Keep the other stops, their minutes and their order (\`keep_order\` true), and keep the deadline unless the user changes it.
Put a new stop where the user says, or else before the destination.`;

export function systemPrompt({ hasOrigin, changesTrip }: { hasOrigin: boolean; changesTrip: boolean }) {
    const start = hasOrigin
        ? "The user's starting point is known. The tools use it automatically."
        : "The user's starting point is unknown. Before planning a route, use `ask_user` to ask where they are starting from.";
    return [PROMPT, "# This request", start, changesTrip ? CHANGE_TRIP : ""].join("\n\n");
}

const MAX_STEPS = 8;
const MAX_CALLS_PER_STEP = 6;
const MODEL_LIMIT_MS = 10_000;
const TOTAL_LIMIT_MS = 25_000;

export type PlanRequest = {
    message: string;
    origin: LatLng | null;
    utcOffsetMin: number;
    conversation: Conversation;
    currentTrip?: { stops: Stop[]; deadline: Date | null };
    now?: Date;
};

export type PlannerReply =
    | { kind: "clarify"; question: string; options: { ref: string; place: Place }[] }
    | { kind: "proposal"; trip: DraftTrip; schedule: Schedule; unverified: string[] }
    | { kind: "fallback"; reason: string };

// A trip to change is added as data, with refs the model can use. It isn't part of the instructions,
// because place names come from outside.
function userText({ message, currentTrip, conversation, utcOffsetMin }: PlanRequest, now: Date) {
    if (!currentTrip) return message;
    const { stops, deadline } = currentTrip;
    const trip = {
        stops_in_order: stops.map((stop) => ({ ref: addPlace(conversation, stop), name: stop.name, minutes: stop.minutes })),
        arrive_by: deadline && deadline > now ? clockTime(deadline, utcOffsetMin) : "no deadline",
    };
    return `${message}\n\nMy current trip: ${JSON.stringify(trip)}`;
}

// What one request took.
export type Trace = {
    toolCalls: { name: string; outcome: ToolOutcome["kind"] }[];
    latencyMs: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
};

function resultForModel(outcome: ToolOutcome) {
    if (outcome.kind === "ok") return outcome.result;
    if (outcome.kind === "ask" || outcome.kind === "save") return { status: "shown to the user" };
    return { error: outcome.message };
}

export async function planTrip(request: PlanRequest, model: ModelAdapter, maps: MapsProvider) {
    const trace: Trace = { toolCalls: [], latencyMs: 0, tokensIn: 0, tokensOut: 0, costUsd: 0 };
    const startedAt = Date.now();
    let reply: PlannerReply;
    try {
        reply = await findReply(request, model, maps, trace);
    } catch (err) {
        reply = { kind: "fallback", reason: (err as Error).message };
    }
    trace.latencyMs = Date.now() - startedAt;
    return { reply, trace };
}

// Lets the model call tools, step by step, until it asks the user something or proposes a trip.
async function findReply(request: PlanRequest, model: ModelAdapter, maps: MapsProvider, trace: Trace): Promise<PlannerReply> {
    const { origin, utcOffsetMin, conversation, currentTrip, now = new Date() } = request;
    const system = systemPrompt({ hasOrigin: origin !== null, changesTrip: currentTrip !== undefined });
    const stopAt = Date.now() + TOTAL_LIMIT_MS;
    conversation.messages.push({ role: "user", text: userText(request, now) });

    for (let step = 1; step <= MAX_STEPS && Date.now() < stopAt; step++) {
        const timeoutMs = Math.min(MODEL_LIMIT_MS, stopAt - Date.now());
        const answer = await model.generate({ system, messages: conversation.messages, tools: toolDefinitions, timeoutMs });
        trace.tokensIn += answer.usage.tokensIn;
        trace.tokensOut += answer.usage.tokensOut;
        trace.costUsd += answer.usage.costUsd;

        const calls = answer.toolCalls;
        if (calls.length > MAX_CALLS_PER_STEP) return { kind: "fallback", reason: `The model made ${calls.length} tool calls at once` };

        const outcomes = await Promise.all(calls.map((call) => runTool(call, { maps, conversation, origin })));
        trace.toolCalls.push(...calls.map(({ name }, i) => ({ name, outcome: outcomes[i].kind })));
        conversation.messages.push(
            { role: "model", raw: answer.raw },
            { role: "tools", results: calls.map(({ id, name }, i) => ({ id, name, result: resultForModel(outcomes[i]) })) },
        );

        for (const outcome of outcomes) {
            if (outcome.kind === "ask") {
                return { kind: "clarify", question: outcome.question, options: outcome.options };
            }
            if (outcome.kind === "save") {
                const { trip, unverified } = outcome;
                const schedule = await scheduleTrip(trip, maps, now, utcOffsetMin);
                return { kind: "proposal", trip, schedule, unverified };
            }
        }
    }
    return { kind: "fallback", reason: "The planner ran out of steps or time" };
}
