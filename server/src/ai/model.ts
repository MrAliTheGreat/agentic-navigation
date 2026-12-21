export type ToolDefinition = {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
};

export type ToolCall = { id: string; name: string; args: unknown };

export type ModelMessage =
    | { role: "user"; text: string }
    | { role: "model"; text: string | null; toolCalls: ToolCall[]; raw?: unknown }
    | { role: "tool"; callId: string; name: string; result: unknown };

export type ModelRequest = {
    system: string;
    messages: ModelMessage[];
    tools: ToolDefinition[];
    timeoutMs: number;
};

export type ModelResponse = {
    text: string | null;
    toolCalls: ToolCall[];
    raw?: unknown;
    usage: { tokensIn: number; tokensOut: number };
};

export interface ModelAdapter {
    name: string;
    generate(request: ModelRequest): Promise<ModelResponse>;
}

export type ModelErrorKind = "timeout" | "unavailable" | "bad_response";

export class ModelError extends Error {
    kind: ModelErrorKind;

    constructor(kind: ModelErrorKind, message: string) {
        super(message);
        this.kind = kind;
    }
}

export type ScriptStep = { toolCalls?: { name: string; args: unknown }[]; text?: string } | ModelError;

// A stand-in for tests: it gives the planned answers in order and keeps every request, so a test can check what was sent.
export function createScriptedModel(steps: ScriptStep[]) {
    const requests: ModelRequest[] = [];
    let callCount = 0;

    const model: ModelAdapter = {
        name: "scripted",
        async generate(request) {
            requests.push(structuredClone(request));
            const step = steps[requests.length - 1];
            if (!step) throw new Error(`The script has only ${steps.length} steps`);
            if (step instanceof ModelError) throw step;

            const toolCalls = (step.toolCalls ?? []).map((call) => ({ id: `call_${++callCount}`, ...call }));
            return { text: step.text ?? null, toolCalls, usage: { tokensIn: 100, tokensOut: 20 } };
        },
    };
    return { model, requests };
}
