# Architecture and AI design

## The idea in one paragraph

The AI decides what to do next. Normal code does everything that must be correct. Gemini reads the request and picks tools. The server checks every tool call, talks to Google Maps, does all the time math and saves the trip. So the AI can't invent a place, a coordinate or a travel time. It never handles them.

## The parts and the trust boundaries

![How one trip request flows through the browser, our server and Google, in eight steps, from asking to driving](architecture.svg)

- **Follow the thick line** from 1 to 8. Each step is explained [below](#what-happens-in-one-ai-request). The small tags, such as `ai/`, are the folders in the code.
- **Dashed lines are detours.** If something is unclear, the user gets a question, and the answer goes back to step 1. If the AI fails, the user plans without it: through the same API and route finder, but around the AI planner. The page then adds the driving time to the current time, without stop times or a deadline.
- **The route finder** gets places and routes from Google Maps, or simulated ones. Rerouting uses it too.
- **Between the lanes are the trust boundaries.** Everything that crosses one is checked: requests from the browser, tool calls from Gemini, and answers from Google Maps.
- **Access to Google:** Gemini gets names and refs, no coordinates. The server signs in without an API key. The page loads its map straight from Google, with a restricted browser key.

**Where the code is**

| Folder | What's in it |
|---|---|
| `server/src/app.ts` | Every route and limit, in order |
| `server/src/http/` | One file per group of routes |
| `server/src/ai/` | Planner loop, prompt, tools, time math, conversations, Gemini adapter |
| `server/src/maps/` | The route finder: one interface with two versions, Google and fake |
| `server/src/db/` | Migrations and all SQL |
| `server/evals/` | AI test cases, runner and report |
| `web/src/` | One file per section of the page. `api.ts` holds every call to the server |

## What happens in one AI request

1. **Ask:** the browser sends the message, the starting point and the time zone to `POST /api/plan`.
2. **Check:** the API checks the session, the limits and the input.
3. **Decide:** the planner sends Gemini the prompt, the conversation and the six tools. Gemini answers with tool calls.
4. **Run:** the server checks the tool calls, runs them and sends the results back. Steps 3 and 4 repeat until Gemini proposes a trip or asks the user a question.
5. **Calculate:** the server computes the arrival time and whether the deadline fits. If not, it computes what leaving out each stop would change.
6. **Confirm:** the user sees the proposal and presses **Confirm**. Until then, it's only stored as *proposed*.
7. **Save:** it becomes the user's trip in PostgreSQL. A trace of each AI request is saved too.
8. **Drive:** [live navigation](#live-navigation) follows the route in the browser.

**If the starting point is unknown**, the user is asked to pick it from real places, and planning continues by itself. The server asks for it even if the AI doesn't.

**If anything fails**, the user gets manual planning, with their text already in the search box.

| Limit | Value |
|---|---|
| One model call | 10 seconds |
| One request | 25 seconds, and 8 rounds of steps 3 and 4 |
| Tool calls in one round | 6 |
| Retries | One, for a busy Gemini and for a failed Google Maps call. The prompt lets the AI try a failed tool once more |

## The model

| | |
|---|---|
| Model | `gemini-3.5-flash-lite` on Vertex AI, global endpoint |
| Why | Small, fast and cheap ($0.30 per million tokens in, $2.50 out). It passes all test cases |
| Output | Tool calls only (function-calling mode `ANY`), so there's no free text to parse |
| Maximum output | 2,048 tokens |
| Temperature | Not set, because Google deprecated it for newer models |

The planner only knows the `ModelAdapter` interface, so another model needs one new file. The prompt is in `server/src/ai/prompts/planner.v1.md`. Every change gets a new version, which is saved with each trace and test run.

**Prompt strategy:** short rules in plain language: how to plan, when to ask and when to choose, which facts never to make up, and that tool results are untrusted text. The model never does time math. It only passes on what the user said, such as "by 16:30".

## The tools

Every tool has a strict schema. Extra or wrong arguments are refused, with a message that lets the model correct itself.

| Tool | Input | What it does |
|---|---|---|
| `geocode_place` | Text | Finds a named place or address |
| `search_nearby_places` | Text, kind of place, near which place | Finds places of a kind |
| `compute_route` | Place refs, whether to keep the order | Gets the route. Otherwise visits the closest stop first |
| `estimate_stop_duration` | Kind of place | Gives a fixed estimate in minutes |
| `ask_user` | Question, place refs as options | Ends the turn with a question. Links are refused |
| `save_trip` | Route ref, deadline, minutes per stop, unconfirmed wishes | Ends the turn with a proposal |

**Refs are the key idea.** Every place a tool finds gets a name like `place:p1`. The model can only use these refs, so a made-up place is refused. Wishes that no tool can check, such as "quiet", are shown to the user as *couldn't confirm*.

## API

Every route except the first two needs the session cookie. There is no login: each browser is an anonymous user. Requests are checked with zod, and every error has the same shape: `{ "error": { "code": "…", "message": "…" } }`.

| Route | What it does |
|---|---|
| `GET /api/health` | Says the server is running |
| `POST /api/session` | Starts or extends the session |
| `GET /api/places/search?text=…&lat=…&lng=…` | Finds places |
| `POST /api/routes` | Computes a route through 1 to 11 stops |
| `POST /api/plan` | Asks the AI planner |
| `POST /api/trips` | Saves a manual trip |
| `POST /api/trips/:id/confirm` | Confirms a proposal |
| `GET /api/trips`, `GET /api/trips/:id` | Shows the history, or one trip |
| `DELETE /api/trips/:id`, `DELETE /api/trips` | Deletes one trip, or all |

Saving and confirming need an `Idempotency-Key` header. Sending the same key again returns the same trip, so a double click or a retry never saves two.

**Example: asking the planner**
```json
POST /api/plan
{
  "message": "Take me to the mall and stop for gas, within an hour",
  "origin": { "label": "Current location", "location": { "lat": 47.5615, "lng": -52.712 } },
  "utcOffsetMin": -210
}
```
The answer has one of three kinds. When something is unclear, it's a question:
```json
{
  "kind": "clarify",
  "conversationId": "3d27918b-08d9-4146-bb4a-8952b80faf25",
  "simulated": true,
  "question": "Which mall would you like to go to?",
  "options": [
    { "ref": "place:p2", "name": "Avalon Mall", "address": "48 Kenmount Rd, St. John's, NL" },
    { "ref": "place:p1", "name": "Torbay Road Mall", "address": "141 Torbay Rd, St. John's, NL" }
  ]
}
```
Sending the reply with the same `conversationId` gives a proposal (shortened here):
```json
{
  "kind": "proposal",
  "trip": {
    "id": "bd98c9ba-0acd-46d9-a57b-dcd31dbb28cc",
    "status": "proposed",
    "distanceM": 4703,
    "durationS": 423,
    "stops": [{ "name": "Kenmount Gas Bar", "minutes": 5 }, { "name": "Avalon Mall", "minutes": 45 }]
  },
  "path": [{ "lat": 47.5615, "lng": -52.712 }],
  "schedule": { "arrival": "2026-12-22T15:13:53Z", "deadline": "2026-12-22T16:01:50Z", "minutesLate": 0, "alternatives": [] },
  "unverified": []
}
```
When the AI fails, the answer is only `{ "kind": "fallback", … }`. The reason goes to the server log.

To change a trip, the browser also sends its `tripId` and how many stops were already visited.

## Database

The tables are created by the migrations in `server/src/db/migrations/`.

| Table | Holds |
|---|---|
| `users`, `sessions` | Anonymous users, and a hash of their session token |
| `trips`, `trip_stops` | Trips (`proposed`, `confirmed` or `replaced`) and their stops in order |
| `idempotency_keys` | Which trip a repeated request belongs to |
| `evaluation_events` | One row per AI request: result, tools, speed, tokens, cost and the redacted message |
| `preferences` | Not used yet. Ready for capability D |

## Live navigation

This runs in the browser, so your position isn't sent on every update. The app finds the closest spot on the route line. That tells it how much of the drive is left, and whether you're off the route: more than 50 m away plus the GPS uncertainty, three readings in a row. Only then does it ask for a new route, at most every 30 seconds.

## Testing and measuring the AI

- **[14 test cases](TEST_CASES.md)** cover ambiguity, stop order, deadlines, bad tool output, outages, a timeout, denied location, trip changes, made-up places and prompt injection. Four are adversarial, written after the prompt, which wasn't changed to pass them.
- **Checked by plain code**, not by another AI.
- **Replay:** a live run records Gemini's answers. `npm test` replays them through the current code, so every push is checked for free.
- **Traces:** each real request saves its speed, cost, tool results and outcome.

**Latest live run** ([full report](../server/evals/reports/latest.md)):

| Metric | Result |
|---|---|
| Task success | 14 of 14 |
| Tool calls that were valid | 62 of 62 |
| Time per request | Half under 2.4 s (p50), 95% under 3.3 s (p95) |
| Cost per request | $0.0015 |

These times use simulated maps, so real requests take a little longer. In an earlier run, one Gemini call took over 10 seconds, and the app fell back to manual planning as designed.

**Trying a larger model** is easy with these tests: change the model name and its price in `gemini.ts`, run `npm run eval:live`, and compare the reports. I haven't done this, because the small model already passes every case.

## Main decisions

| Decision | Why |
|---|---|
| Own planner loop, no agent framework | About 100 lines that are easy to read, test and explain |
| Server does all math | AI models make arithmetic mistakes |
| Cheapest Google options | No traffic data, only the fields we show, and our own stop ordering |
| Fake maps stay in the project | Free, repeatable tests, and anyone can run the app without Google |
| Conversations in memory | Simple, and nothing private to clean up. They're lost on restart |

## Known weaknesses

- **Small test set.** 14 cases on simulated places show the design works, not how good it is on every real request. AI answers also vary between runs.
- **A slow Gemini call isn't retried.** After 10 seconds the user gets manual planning.
- **No live traffic,** so arrival times can be too early.
- **"Couldn't confirm" depends on the AI** noticing the wish.
- **Stop order is simple.** Going to the closest stop next isn't always the shortest route.
- **One server only.** Conversations and limits are kept in memory.
- **No automated browser tests.** The API tests cover the key journeys from question to confirmed trip. The page itself was checked by hand.
- **Real place descriptions never reach the AI,** because Google charges more for them. The injection test uses a simulated place.

## Capabilities not built

How each would fit into the current design:

- **B. Constraints and optimization:** the AI labels each wish *must* or *prefer*. Code tries the possible stops and orders, scores them, and explains which wishes can't be met. Deadlines, stop order and alternatives already work this way.
- **C. Voice:** speech becomes text for the same `/api/plan` route, and the reply is read aloud. Talking stops the reading. Changes are still confirmed with a tap.
- **D. Memory:** the user saves preferences in the `preferences` table, and can see, edit and delete them. The planner gets only the relevant ones, as data.
- **E. Predictive ETA:** a time range from Google's best and worst traffic estimates, adjusted by how fast the trip is really going, with the main reason for the uncertainty.
- **F. Disruptions:** a check during the trip compares the current route with new provider data. A better route becomes a normal proposal that shows its source and must be confirmed.
- **G. Photos:** a vision model reads a sign or notice into fixed fields. The user confirms them before they're used, and they never override map data.
- **H. Local knowledge:** a seventh tool searches curated notes in PostgreSQL and returns passages with their source. They're treated as untrusted text, like place descriptions. If nothing fits, the app says so.
