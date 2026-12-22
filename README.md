# Agentic Navigation

An AI navigation web app. You type a trip in your own words, such as *"Take me to the Avalon Mall, stop for gas, and be there by 4:30 pm"*. The app asks when something is unclear, finds real places, plans the route, checks the deadline, and guides you while you drive.

**Stack:** TypeScript, React, Node.js + Express, PostgreSQL, Gemini on Vertex AI, Google Maps (Places and Routes).

**More documentation**
- [Architecture and AI design](docs/ARCHITECTURE.md)
- [Security and privacy](docs/SECURITY_PRIVACY.md)
- [Test cases with expected and actual results](docs/TEST_CASES.md)

## What it does

| Feature | How it works |
|---|---|
| Location | Asks for permission. If it's denied, you enter a starting point instead |
| Plan with AI | Understands stops, order, deadlines and wishes. Asks one question when the destination is unclear |
| Plan it yourself | Search, add stops, get a route. Also the fallback when the AI fails |
| Proposal | Stops, route, distance, arrival time, and whether you make your deadline. Nothing is saved until you confirm |
| Change a trip | "Add a pharmacy after the gas station" changes the trip you're on, after you confirm it |
| Live navigation | Follows your position, updates the arrival time, and gets a new route when you leave the old one |
| History | View, delete one, delete all |

**Advanced capabilities built:** A (trip-planning agent), I (evaluation and observability) and J (AI security). The others have a short [design note](docs/ARCHITECTURE.md#capabilities-not-built).

**Acceptance scenarios**

| Scenario | What happens |
|---|---|
| Ambiguous request | "Take me to the mall" shows the real malls it found as buttons |
| Constraint conflict | Says how late you'd be, and what leaving out each stop would change |
| Mid-trip change | Keeps the other stops and the deadline, and asks you to confirm |
| Untrusted place content | Instructions hidden in a place description are treated as text, never followed |
| Provider or model outage | Opens manual planning with your text already filled in |

## Run it

You need **Node.js 22.12 or newer** (built with 26) and **PostgreSQL** (built with 18). No Google account is needed: by default the app uses simulated places in St. John's, and the AI is off.

**1. Install**
```bash
npm install
```

**2. Create the database roles.** This asks for two passwords. Use letters and digits only.
```bash
sudo -u postgres psql -f server/src/db/roles.sql
```

**3. Create a file named `.env`** in the project folder, with your two passwords filled in:
```bash
DATABASE_URL=postgres://hariat_app:APP_PASSWORD@127.0.0.1:5432/hariat
DATABASE_OWNER_URL=postgres://hariat_owner:OWNER_PASSWORD@127.0.0.1:5432/hariat

# Only for npm test
TEST_DATABASE_URL=postgres://hariat_app:APP_PASSWORD@127.0.0.1:5432/hariat_test
TEST_DATABASE_OWNER_URL=postgres://hariat_owner:OWNER_PASSWORD@127.0.0.1:5432/hariat_test
```

**4. Create the tables, then start the server and the web app** in two terminals:
```bash
npm run db:migrate
npm run dev          # terminal 1
npm run dev:web      # terminal 2
```

Open **http://localhost:5173**. Without a browser key, a message replaces the map, and everything else works.

### Use real Google data (optional)

1. In a Google Cloud project with billing, turn on the APIs:
   ```bash
   gcloud config set project your-project-id
   gcloud services enable places.googleapis.com routes.googleapis.com maps-backend.googleapis.com aiplatform.googleapis.com
   ```
2. Sign in. The server uses this login, so it needs no API key:
   ```bash
   gcloud auth application-default login
   ```
3. Create one browser key for the map. Restrict it to the *Maps JavaScript API* and to `http://localhost:5173/*`.
4. Add to `.env`, then restart both terminals:
   ```bash
   MAPS_PROVIDER=google
   AI_PROVIDER=gemini
   GOOGLE_CLOUD_PROJECT=your-project-id
   VITE_GOOGLE_MAPS_BROWSER_KEY=your-browser-key
   ```

To limit costs, the server makes at most 150 Google Maps calls a day. Change that with `GOOGLE_MAPS_DAILY_LIMIT`.

## Test it

| Command | What it does |
|---|---|
| `npm test` | All tests, including a replay of Gemini's recorded answers. No cloud calls |
| `npm run typecheck` | Checks the types |
| `npm run eval:live` | Runs the 14 AI test cases with the real Gemini (about 2 cents), and writes the [report](server/evals/reports/latest.md) |

GitHub Actions runs the first two on every push.

## What is simulated

- **Fake maps** (the default): 12 places in St. John's and straight-line routes at 40 km/h. The app labels them as simulated.
- **Time at stops:** a fixed estimate for each kind of place, such as 5 minutes for gas. Labelled as an estimate.
- **AI test cases:** the real Gemini, but always with the fake maps, so every run sees the same places.

## Known limitations

- **No live traffic.** Arrival times use Google's driving time without traffic, plus the time at stops.
- **User data is temporary.** Each browser is an anonymous user, and data is deleted after 30 days without a visit. That's fine for this assessment, but a real product needs a login, so users keep their data across visits and devices.
- **Reloading the page ends the current trip on screen.** It stays in your history.
- More in [known weaknesses](docs/ARCHITECTURE.md#known-weaknesses) and [before real use](docs/SECURITY_PRIVACY.md#before-real-use).

## How it was built

I chose the scope (capabilities A, I and J) and the main design: TypeScript throughout, Gemini on Vertex AI, anonymous sessions instead of a login, low cost, and a small codebase. I reviewed every step before committing it, asked for changes and simplifications, and ran all checks with real Google services. Documentation is reviewed and more clear explanations and figures are added.

**AI tools:** Claude Code (Anthropic) wrote most of the code, tests and documentation in small steps, following a plan I designed. It worked with simulated services only, never with my Google Cloud project.
