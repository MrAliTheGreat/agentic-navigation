import type { Pool } from "pg";

// Replaced from top to bottom. Names can't be recognized this way, which is one reason traces hold no user id.
const PERSONAL_DATA: [RegExp, string][] = [
    [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
    [/-?\d{1,3}\.\d{3,}/g, "[coordinate]"],
    [/\+\d[\d\s().-]{7,}\d|(\(?\d{3}\)?[\s.-]?)?\b\d{3}[\s.-]?\d{4}\b/g, "[phone]"],
    [/\b[a-z]\d[a-z] ?\d[a-z]\d\b/gi, "[postal code]"],
    [/\b\d+[a-z]?\s+(?!min|hour|hr|am\b|pm\b|km)([\w'.-]+\s+){1,3}(street|st|road|rd|avenue|ave|drive|dr|lane|ln|crescent|cres|boulevard|blvd)\b/gi, "[address]"],
];

export function redact(text: string) {
    return PERSONAL_DATA.reduce((result, [pattern, label]) => result.replace(pattern, label), text);
}

export type NewTrace = {
    conversationId: string;
    promptVersion: string;
    model: string;
    outcome: "clarify" | "proposal" | "fallback";
    toolCalls: { name: string; outcome: string }[];
    latencyMs: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    message: string;
    fallbackReason?: string;
};

export async function saveTrace(pool: Pool, trace: NewTrace) {
    const payload = { message: redact(trace.message), fallbackReason: trace.fallbackReason };
    await pool.query(
        `INSERT INTO evaluation_events
             (source, conversation_id, prompt_version, model, outcome, tool_calls, latency_ms, tokens_in, tokens_out, cost_usd, redacted_payload)
         VALUES ('live', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
            trace.conversationId,
            trace.promptVersion,
            trace.model,
            trace.outcome,
            JSON.stringify(trace.toolCalls),
            trace.latencyMs,
            trace.tokensIn,
            trace.tokensOut,
            trace.costUsd,
            JSON.stringify(payload),
        ],
    );
}
