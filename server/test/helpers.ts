import type { Express } from "express";
import request from "supertest";
import type { ModelAdapter, ModelRequest, ToolCall } from "../src/ai/model";
import { loadDotEnv } from "../src/config";
import { createPool } from "../src/db/database";

export const downtown = { lat: 47.5615, lng: -52.712 };

// Tests delete data, so they refuse any database whose name doesn't end in _test.
export function testDatabaseUrl(name: string) {
    loadDotEnv();
    const url = process.env[name];
    if (!url) throw new Error(`${name} is not set. Add it to .env.`);
    if (!new URL(url).pathname.endsWith("_test")) throw new Error(`${name} must point to a database whose name ends in _test`);
    return url;
}

export function createTestPool() {
    return createPool(testDatabaseUrl("TEST_DATABASE_URL"));
}

// Starts a session, and returns the "sid=..." cookie a browser would send back.
export async function newCookie(app: Express) {
    const res = await request(app).post("/api/session");
    return res.get("Set-Cookie")![0].split(";")[0];
}

// Stands in for Gemini. Each step is the tool calls to answer with, or an error to throw.
// It keeps a copy of every request, so a test can check what the model was sent.
export function createScriptedModel(steps: (ToolCall[] | Error)[]) {
    const requests: ModelRequest[] = [];
    const model: ModelAdapter = {
        name: "scripted",
        async generate(request) {
            const step = steps[requests.length];
            requests.push(structuredClone(request));
            if (!step) throw new Error(`The script has only ${steps.length} steps`);
            if (step instanceof Error) throw step;
            return { toolCalls: step, raw: step, usage: { tokensIn: 100, tokensOut: 20, costUsd: 0.0001 } };
        },
    };
    return { model, requests };
}
