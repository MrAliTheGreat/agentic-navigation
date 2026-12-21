export type ToolCall = { id?: string; name: string; args: unknown };
export type ToolResult = { id?: string; name: string; result: unknown };

export type ModelMessage =
    | { role: "user"; text: string }
    | { role: "model"; raw: unknown }
    | { role: "tools"; results: ToolResult[] };

export type ModelRequest = {
    system: string;
    messages: ModelMessage[];
    tools: { name: string; description: string; parameters: object }[];
    timeoutMs: number;
};

export type ModelResponse = {
    toolCalls: ToolCall[];
    raw: unknown;
    usage: { tokensIn: number; tokensOut: number; costUsd: number };
};

export interface ModelAdapter {
    name: string;
    generate(request: ModelRequest): Promise<ModelResponse>;
}

export const aiOff: ModelAdapter = {
    name: "off",
    generate: async () => {
        throw new Error("The AI is turned off. Set AI_PROVIDER=gemini to use it.");
    },
};
