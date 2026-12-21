import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolCall } from "../src/ai/model";
import { createApp } from "../src/app";
import { createPool } from "../src/db/pool";
import { redact } from "../src/db/traces";
import { createFakeMapsProvider } from "../src/maps/fake";
import { testDatabaseUrl } from "./helpers/db";
import { createScriptedModel } from "./helpers/scripted-model";

const pool = createPool(testDatabaseUrl("TEST_DATABASE_URL"));

// An app whose model gives planned answers. ask() sends one message to the planner.
async function setUp(steps: (ToolCall[] | Error)[]) {
    const { model, requests } = createScriptedModel(steps);
    const app = createApp({ pool, maps: createFakeMapsProvider(), model });
    const newUser = async () => (await request(app).post("/api/session")).get("Set-Cookie")![0].split(";")[0];
    const body = { message: "Avalon Mall", origin: { label: "Current location", location: { lat: 47.5615, lng: -52.712 } }, utcOffsetMin: -210 };
    const ask = (cookie: string, more: object = {}) => request(app).post("/api/plan").set("Cookie", cookie).send({ ...body, ...more });
    return { app, ask, newUser, requests };
}

const find = [{ name: "geocode_place", args: { query: "Avalon Mall" } }];
const route = [{ name: "compute_route", args: { stop_refs: ["place:p1"], keep_order: true } }];
const save = [{ name: "save_trip", args: { route_ref: "route:r1", arrive_within_minutes: 60, unverified: ["quiet"] } }];
const question = [{ name: "ask_user", args: { question: "Which mall?", option_refs: ["place:p1", "place:p2"] } }];

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(async () => {
    await pool.query("DELETE FROM users");
    // Other test files use this table too.
    await pool.query("DELETE FROM evaluation_events WHERE model = 'scripted'");
    await pool.end();
});

describe("POST /api/plan", () => {
    it("returns a proposal that becomes a trip only once it's confirmed", async () => {
        const { app, ask, newUser } = await setUp([find, route, save]);
        const alice = await newUser();
        const history = async () => (await request(app).get("/api/trips").set("Cookie", alice)).body.trips;

        const res = await ask(alice);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ kind: "proposal", simulated: true, unverified: ["quiet"], schedule: { minutesLate: 0 } });
        expect(res.body.trip).toMatchObject({ status: "proposed", originLabel: "Current location", stops: [{ name: "Avalon Mall" }] });
        expect(res.body.trip.deadline).toBe(res.body.schedule.deadline);
        expect(res.body.path).toHaveLength(2);
        expect(await history()).toEqual([]);

        await request(app).post(`/api/trips/${res.body.trip.id}/confirm`).set("Cookie", alice).set("Idempotency-Key", randomUUID()).expect(200);
        expect(await history()).toHaveLength(1);
    });

    it("returns a question, and continues the conversation with the answer", async () => {
        const { ask, newUser, requests } = await setUp([find, question, route, save]);
        const alice = await newUser();

        const first = await ask(alice, { message: "The mall" });
        expect(first.body).toMatchObject({ kind: "clarify", question: "Which mall?", options: [{ ref: "place:p1" }, { ref: "place:p2" }] });
        // Only what the buttons need, not the untrusted description.
        expect(Object.keys(first.body.options[0])).toEqual(["ref", "name", "address"]);

        const second = await ask(alice, { message: "The first", conversationId: first.body.conversationId });
        expect(second.body).toMatchObject({ kind: "proposal", conversationId: first.body.conversationId });
        expect(requests[2].messages[0]).toEqual({ role: "user", text: "The mall" });
    });

    it("changes a confirmed trip, which stays as it is until the change is confirmed", async () => {
        const changed = [{ name: "compute_route", args: { stop_refs: ["place:p1"], keep_order: true } }];
        const { app, ask, newUser } = await setUp([find, route, save, changed, save]);
        const alice = await newUser();
        const confirm = (id: string) => request(app).post(`/api/trips/${id}/confirm`).set("Cookie", alice).set("Idempotency-Key", randomUUID());
        const statusOf = async (id: string) => (await request(app).get(`/api/trips/${id}`).set("Cookie", alice)).body.trip.status;
        const original = (await ask(alice)).body.trip.id;
        await confirm(original);

        const change = await ask(alice, { message: "Add a pharmacy", tripId: original });
        expect(change.body.trip).toMatchObject({ status: "proposed", replacesTripId: original });
        expect(await statusOf(original)).toBe("confirmed");

        await confirm(change.body.trip.id);
        expect(await statusOf(original)).toBe("replaced");
        // It can't be changed a second time, and nobody else can change it at all.
        expect((await ask(alice, { tripId: original })).status).toBe(409);
        expect((await ask(await newUser(), { tripId: change.body.trip.id })).status).toBe(404);
    });

    it("leaves out the stops the user has already visited", async () => {
        const both = [{ name: "compute_route", args: { stop_refs: ["place:p2", "place:p1"], keep_order: true } }];
        const { app, ask, newUser, requests } = await setUp([find, both, save, question]);
        const alice = await newUser();
        const { trip } = (await ask(alice)).body;
        await request(app).post(`/api/trips/${trip.id}/confirm`).set("Cookie", alice).set("Idempotency-Key", randomUUID());

        await ask(alice, { message: "Add coffee", tripId: trip.id, visitedStops: 1 });

        const { text } = requests.at(-1)!.messages[0] as { text: string };
        expect(text).toContain(trip.stops[1].name);
        expect(text).not.toContain(trip.stops[0].name);
    });

    it("never lets a user into someone else's conversation", async () => {
        const { ask, newUser, requests } = await setUp([find, question, question]);
        const first = await ask(await newUser(), { message: "My secret trip" });

        const stolen = await ask(await newUser(), { message: "What was said?", conversationId: first.body.conversationId });

        expect(stolen.body.conversationId).not.toBe(first.body.conversationId);
        expect(JSON.stringify(requests.at(-1)!.messages)).not.toContain("secret");
    });

    it("falls back without telling the user why, and logs the reason", async () => {
        const { ask, newUser } = await setUp([new Error("Gemini is down")]);
        const res = await ask(await newUser());
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ kind: "fallback", conversationId: expect.any(String), simulated: true });
        expect(vi.mocked(console.error).mock.calls.flat()).toContain("Gemini is down");
    });

    it("rejects a message that is empty or too long, and a missing time zone", async () => {
        const { ask, newUser } = await setUp([]);
        const alice = await newUser();
        for (const bad of [{ message: " " }, { message: "x".repeat(501) }, { utcOffsetMin: undefined }]) {
            expect((await ask(alice, bad)).status).toBe(400);
        }
    });

    it("allows 10 requests a minute per user, without slowing down anyone else", async () => {
        const { ask, newUser } = await setUp([]);
        const alice = await newUser();
        for (let i = 0; i < 10; i++) expect((await ask(alice)).status).toBe(200);
        expect((await ask(alice)).status).toBe(429);
        expect((await ask(await newUser())).status).toBe(200);
    });
});

describe("traces", () => {
    const tracesOf = async (conversationId: string) =>
        (await pool.query("SELECT * FROM evaluation_events WHERE conversation_id = $1 ORDER BY created_at", [conversationId])).rows;

    it("records every request without saying who or where the user is", async () => {
        const { ask, newUser } = await setUp([find, question, new Error("Gemini is down")]);
        const alice = await newUser();
        const { conversationId } = (await ask(alice, { message: "The mall, then 12 Elm Street. Call me on 709-555-0123." })).body;
        await ask(alice, { message: "The first", conversationId });

        const [first, second] = await tracesOf(conversationId);

        expect(first).toMatchObject({
            source: "live",
            model: "scripted",
            prompt_version: "planner.v1",
            outcome: "clarify",
            tool_calls: [
                { name: "geocode_place", outcome: "ok" },
                { name: "ask_user", outcome: "ask" },
            ],
            tokens_in: 200,
            tokens_out: 40,
            cost_usd: "0.000200",
            redacted_payload: { message: "The mall, then [address]. Call me on [phone]." },
        });
        expect(second).toMatchObject({ outcome: "fallback", tool_calls: [], redacted_payload: { fallbackReason: "Gemini is down" } });
        // Not the starting point either.
        expect(JSON.stringify([first, second])).not.toMatch(/47\.56|Current location/);
    });

    it("still answers the user when the trace can't be saved", async () => {
        const { ask, newUser } = await setUp([find, question]);
        const alice = await newUser();
        const query = pool.query.bind(pool) as any;
        const spy = vi.spyOn(pool, "query").mockImplementation(((sql: string, values: unknown[]) =>
            sql.includes("evaluation_events") ? Promise.reject(new Error("disk full")) : query(sql, values)) as any);

        const res = await ask(alice);
        spy.mockRestore();

        expect(res.body.kind).toBe("clarify");
        expect(vi.mocked(console.error).mock.calls.flat()).toContain("disk full");
    });
});

describe("redact", () => {
    it.each([
        ["Send it to jane.doe+maps@mail.example.ca please", "Send it to [email] please"],
        ["I'm at 47.5615, -52.7126", "I'm at [coordinate], [coordinate]"],
        ["Call (709) 555-0123 or 555-0123", "Call [phone] or [phone]"],
        ["Call +44 20 7946 0958", "Call [phone]"],
        ["Pick up my son at 12B Old Mill Road, A1B 2C3", "Pick up my son at [address], [postal code]"],
        ["Avalon Mall, 48 Kenmount Rd, St. John's, NL (place:p1)", "Avalon Mall, [address], St. John's, NL (place:p1)"],
    ])("hides personal data in %j", (text, expected) => {
        expect(redact(text)).toBe(expected);
    });

    it.each([
        "Take me to the mall, stop for gas, and be there by 4:30 pm",
        "Arrive in 20 minutes, then drive to a coffee shop on Water Street",
        "Leave at 4 pm and avoid the main road",
        "Within 1.5 km of the 2 nearest pharmacies",
    ])("leaves %j alone", (text) => {
        expect(redact(text)).toBe(text);
    });
});
