import type { LatLng, MapsProvider } from "../maps/provider";
import type { Conversation } from "./conversations";
import type { ModelAdapter, ModelResponse, ToolCall } from "./model";
import { type CurrentTrip, PROMPT_VERSION, systemPrompt, userMessage } from "./prompt";
import { type Proposal, type Question, type ToolContext, type ToolOutcome, runTool, toolDefinitions } from "./tools";

const MAX_STEPS = 8;
const MAX_CALLS_PER_STEP = 6;
const MODEL_LIMIT_MS = 10_000;
const TOTAL_LIMIT_MS = 25_000;

export type PlanRequest = {
    message: string;
    origin: LatLng | null;
    utcOffsetMin: number;
    conversation: Conversation;
    currentTrip?: CurrentTrip;
    now?: Date;
};

export type PlannerReply = Question | Proposal | { kind: "fallback"; reason: string };

// What the model did for one request, and what that cost.
type Work = {
    toolCalls: { name: string; outcome: ToolOutcome["kind"] }[];
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
};

export type Trace = Work & {
    promptVersion: string;
    model: string;
    outcome: PlannerReply["kind"];
    fallbackReason?: string;
    latencyMs: number;
};

export async function planTrip(request: PlanRequest, model: ModelAdapter, maps: MapsProvider) {
    const startedAt = Date.now();
    const work: Work = { toolCalls: [], tokensIn: 0, tokensOut: 0, costUsd: 0 };
    const reply = await findReply(request, model, maps, work).catch(fallback);
    const trace: Trace = {
        ...work,
        promptVersion: PROMPT_VERSION,
        model: model.name,
        outcome: reply.kind,
        fallbackReason: reply.kind === "fallback" ? reply.reason : undefined,
        latencyMs: Date.now() - startedAt,
    };
    return { reply, trace };
}

function fallback(err: Error): PlannerReply {
    return { kind: "fallback", reason: err.message };
}

// Lets the model call tools, step by step, until it asks the user something or proposes a trip.
async function findReply(request: PlanRequest, model: ModelAdapter, maps: MapsProvider, work: Work): Promise<PlannerReply> {
    const { message, origin, utcOffsetMin, conversation, currentTrip, now = new Date() } = request;
    const context: ToolContext = { maps, conversation, origin, now, utcOffsetMin };
    const system = systemPrompt({ hasOrigin: origin !== null, changesTrip: currentTrip !== undefined });
    conversation.messages.push({ role: "user", text: userMessage(message, currentTrip, context) });

    const stopAt = Date.now() + TOTAL_LIMIT_MS;
    for (let step = 1; step <= MAX_STEPS && Date.now() < stopAt; step++) {
        const timeoutMs = Math.min(MODEL_LIMIT_MS, stopAt - Date.now());
        const answer = await model.generate({ system, messages: conversation.messages, tools: toolDefinitions, timeoutMs });
        addUsage(work, answer.usage);

        const finished = await runTools(answer.toolCalls, context);
        work.toolCalls.push(...finished.map(({ name, outcome }) => ({ name, outcome: outcome.kind })));

        const results = finished.map(({ id, name, outcome }) => ({ id, name, result: resultForModel(outcome) }));
        conversation.messages.push({ role: "model", raw: answer.raw }, { role: "tools", results });

        const reply = finished.map(({ outcome }) => outcome).find(endsTurn);
        if (reply) return reply;
    }
    throw new Error("The planner ran out of steps or time");
}

function addUsage(work: Work, usage: ModelResponse["usage"]) {
    work.tokensIn += usage.tokensIn;
    work.tokensOut += usage.tokensOut;
    work.costUsd += usage.costUsd;
}

async function runTools(calls: ToolCall[], context: ToolContext) {
    if (calls.length > MAX_CALLS_PER_STEP) throw new Error(`The model made ${calls.length} tool calls at once`);
    return Promise.all(calls.map(async (call) => ({ id: call.id, name: call.name, outcome: await runTool(call, context) })));
}

function endsTurn(outcome: ToolOutcome): outcome is Question | Proposal {
    return outcome.kind === "clarify" || outcome.kind === "proposal";
}

function resultForModel(outcome: ToolOutcome) {
    if (outcome.kind === "ok") return outcome.result;
    if (outcome.kind === "clarify") return { status: "shown to the user", question: outcome.question };
    if (outcome.kind === "proposal") return { status: "shown to the user" };
    return { error: outcome.message };
}
