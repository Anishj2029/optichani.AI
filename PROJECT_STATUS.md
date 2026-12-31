# OptiChain.ai project status

Audited on 31 December 2026 against `main` at `4256554`, plus the unmerged branch
`recovery/import-optichain` at `3ff263c`. The schedule that follows from this is in
[ROADMAP.md](ROADMAP.md).

**How this was checked.** The code was read in full. The backend was run against a local
MongoDB 8.0, every endpoint was called, and the UI was driven in headless Chrome. No Gemini key
was available, so the Gemini success path was tested in the UI with a stubbed response. Items
marked *(from code)* were read but not run.

**Update, Phase 0.** Bugs 1, 2, 3, 4, 5, 7, 9, 13 and 15 below are fixed, the normalizer branch is
merged, and tests now run on every pull request. The fix for bug 4 still needs a run with a real
Gemini key.

**Update, Phase 1.** Bugs 10, 11 and 12 are fixed. Shipments, vendors and events are now stored in
MongoDB and read by the dashboard, and the [README](README.md#api) lists the new routes.

**Update, Phase 2.** Bugs 8 and 14 are fixed. Every route except sign-up, login and the health checks
now needs a login, a live feed ticket or a webhook signature.

**Update, Phase 3.** The analysis pipeline exists, with Open-Meteo weather as its first outside source. It
collects evidence but does not judge it yet.

**Update, Phase 4.** Four more sources are connected: waves, road routes and two for public holidays. Evidence is
turned into yes, no or unknown signals, and a simulator sends positions and statuses.

**Update, Phase 5.** Delays are found from movement, and each shipment has a risk score with the factors behind it.

**Update, Phase 6.** The root cause engine works out why a leg is late from the evidence, with Bayes' theorem. The
AI analysis now reads its data from the database instead of trusting the browser.

**Update, Phase 7.** Bug 6 is fixed. The dashboard shows each cause with its evidence, history and a suggested
action, the state of each data source, and vendor scores counted from delivery records. Gemini is removed, so
the AI analysis described below no longer exists.

**Update, Phase 8.** The accuracy of the causes is measured with one command, the demo runs as a browser test, and the
app starts with `docker compose up`. All planned phases are done. What is still simulated: shipments, vendors and their
past deliveries are sample data, and carriers' messages come from the scripted demo or the commands.

The rest of this page describes the code as it was on the audit date.

This replaces the findings in `audit/`, which describe an earlier version of the code. For
example, those files say Gemini is called from the browser, but it now goes through the backend.

## Summary

| Question | Answer |
| --- | --- |
| What works today? | Sign-up and login, the shipment and vendor screens, filters, and a live feed of four scripted delays |
| What is incomplete? | Persistence, access control, the normalizer, AI analysis and scorecards |
| What is broken? | See [Known bugs](#known-bugs). Three of them block normal use |
| How much is left? | About 190 hours: 12 weeks at 16 hours a week |
| What comes first? | Phase 0 of the roadmap: a base that installs, starts and survives bad input |
| What makes it a reliable final-year project? | Delays detected from data, a repeatable risk score, and AI explanations tied to stored evidence |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React dashboard] --> CTX[AppContext reducer]
    JSON[(Bundled Shipment.json and Vendors.json)] --> CTX
    AUTHCTX[AuthContext] --> LS[(localStorage)]
  end
  subgraph Express backend
    SSE["GET /events"]
    HOOK["POST /webhook"]
    TIMER[Scripted demo timer]
    AUTH["/api/auth"]
    AN["/api/analyze"]
  end
  TIMER --> SSE
  HOOK --> SSE
  SSE -->|SSE| CTX
  AUTHCTX --> AUTH
  AUTH --> DB[("MongoDB: users")]
  UI -->|shipment, leg, vendors| AN
  AN --> GEM[Gemini API]
```

The dashboard's shipments, vendors and events live only in the browser. MongoDB has shipment and
vendor collections after seeding, but no route reads them.

## Feature status

### Implemented

| Feature | Where |
| --- | --- |
| Sign-up, login and profile, with hashed passwords and a 30-day JWT | `backend/controllers/authController.js`, `frontend/src/context/AuthContext.jsx` |
| Shipment tracker with leg timeline and status filters | `frontend/src/components/ShipmentTracker.jsx` |
| Live delay feed over SSE, with a heartbeat | `backend/server.js`, `frontend/src/components/LiveFeed.jsx` |
| Gemini calls made from the backend; no key in the frontend build | `backend/services/geminiService.js` |

### Partly implemented

| Feature | What exists | What is missing |
| --- | --- | --- |
| Persistence | Five Mongoose models and a seed script | Shipment, vendor, event and analysis data is never read or written by the app |
| JWT authentication | Token issue, and middleware on `/api/auth/profile` | Protection on every other route; role checks; server-side session check in the UI |
| AI root-cause analysis | Prompt, JSON parsing, results panel | Evidence. Gemini sees only what the browser sends and decides the verdict itself |
| Vendor scorecards | Cards, chart, AI comparison | Calculation from records. The numbers come from a JSON file |
| Event normalization | Validator and 14 passing checks on `recovery/import-optichain` | Not merged. See bug 9 |
| Webhook ingestion | `POST /webhook` broadcasts an event | Authentication, storage, duplicate handling, and checks that the shipment exists |
| Demo reset | `POST /reset` works | The button is missing from the UI (bug 5) |

### Not implemented

- Delay detection. Every delay is scripted or typed in by hand.
- Risk calculation. "At risk" is a list written into the scripted event.
- Weather (Open-Meteo), routes (OSRM) and traffic. The project brief lists the first two as built,
  but no commit on any branch contains code for them.
- GPS or movement tracking, ETA recalculation, and alerts.

### Mock and hardcoded data

| What | Where |
| --- | --- |
| 5 shipments (20 legs: 10 road, 7 sea, 3 air) and 3 vendors | `frontend/src/data/*.json`, with a second copy in `data/` whose shipment titles differ |
| Four scripted delays at 5, 15, 30 and 50 seconds | `backend/webhook-events.js` |
| Promised ETAs from 27 April to 15 May 2026, all now past | `Shipment.json` |
| SSE address `http://localhost:3001/events` | `frontend/src/context/AppContext.jsx:82` |
| Gemini model `gemini-2.0-flash` | `backend/services/geminiService.js:1` |
| Score changes of -4 on-time and +12 blame per AI "vendor fault" verdict | `frontend/src/context/AppContext.jsx:41-48` |

## Known bugs

Severity: **P0** blocks normal use or lets anyone stop the server, **P1** gives wrong results or is
a security gap, **P2** is a smaller defect.

| # | Severity | Bug | Cause |
| --- | --- | --- | --- |
| 1 | P0 | A malformed authorization header, sent without logging in, stops the backend process | `authMiddleware.js` sends a second response after the first, and the error is not caught |
| 2 | P0 | A delay event without a `reason` blanks the whole dashboard | `LiveFeed.jsx:73` assumes `reason` is set, and there is no error boundary |
| 3 | P0 | `npm ci` fails in `frontend/` | `package-lock.json` is out of step with `package.json`. `npm install` works |
| 4 | P1 | AI analysis cannot work, even with a valid key *(from Google's documentation)* | `gemini-2.0-flash` was [shut down on 1 June 2026](https://ai.google.dev/gemini-api/docs/deprecations) |
| 5 | P1 | Reset button missing, scorecard chart lines invisible, analysis panel unstyled | The October import dropped the button and the `App.css` import from `App.jsx` |
| 6 | P1 | AI verdicts change vendor scores. One click took a vendor from 67% to 59% | The reducer applies a penalty per verdict, and React StrictMode sends the request twice in development |
| 7 | P1 | Sign-up accepts any role, including Admin; login does not check input types | `authController.js` trusts the request body |
| 8 | P1 | `/webhook`, `/reset`, `/events` and `/api/analyze/*` need no login, and CORS allows any origin | `protect` is used on one route only |
| 9 | P1 | On the normalizer branch, GPS updates are sent to the UI as delays, and `leg_id` is no longer required | `toLegacySsePayload` always sets `type: "delay"` |
| 10 | P1 | Seeding loses vendor incidents and the monthly and route on-time rates | `Vendor.js` has no incidents field, and `seed.js` does not convert nested field names |
| 11 | P1 | The `Shipment` leg model cannot store `at_risk`, delay hours or a reason | Missing from the schema |
| 12 | P2 | The backend exits if MongoDB is unreachable, so the demo cannot run without it | `config/db.js` calls `process.exit(1)` |
| 13 | P2 | The feed always says "Connecting..." | `AppContext` never provides `sseStatus` |
| 14 | P2 | The dashboard opens for any `userInfo` value in browser storage | The UI never checks the token with the server |
| 15 | P2 | Sign-up without a password returns 500 instead of 400 | No input validation |

## API

| Method and path | Login needed | Behaviour today |
| --- | --- | --- |
| `GET /` | No | Text health message |
| `GET /status` | No | Status, connected clients, uptime |
| `GET /events` | No | SSE stream. The first connection starts the scripted demo |
| `POST /webhook` | No | Requires `shipment_id` and `leg_id`, then broadcasts a delay. Not stored; unknown shipments accepted |
| `POST /reset` | No | Restarts the scripted demo for every connected user |
| `POST /api/auth/register` | No | Body: `name`, `email`, `password`. Returns the user and a token |
| `POST /api/auth/login` | No | Body: `email`, `password`. Returns the user and a token |
| `GET /api/auth/profile` | Yes | Current user |
| `POST /api/analyze/shipments/:id/analyze` | No | Body: `shipment`, `leg`, `vendors`. Ignores `:id`. 503 without a Gemini key |
| `POST /api/analyze/vendors` | No | Body: `vendors`. 503 without a Gemini key |

There are no routes for reading shipments, vendors or events. The brief's `/api/analyze` returns
404; use the two paths above.

## Environment variables

| Variable | Used by | Notes |
| --- | --- | --- |
| `MONGO_URI` | Backend | Required. The process exits without it |
| `JWT_SECRET` | Backend | Required. The value in `.env.example` is public, so never use it in a real deployment |
| `GEMINI_API_KEY` | Backend | Optional. Analysis returns 503 without it |
| `PORT` | Backend | Defaults to 3001 |
| `VITE_BACKEND_URL` | Frontend | Not documented in the repository. The SSE connection ignores it |

A pattern search of the full history of both branches found no Gemini keys or MongoDB passwords.

## Database

| Collection | Model | Written by | Read by |
| --- | --- | --- | --- |
| `users` | `User` | Sign-up | Login, profile |
| `shipments` | `Shipment` | `seed.js` only | Nothing |
| `vendors` | `Vendor` | `seed.js` only, with data loss (bug 10) | Nothing |
| `shipmentevents` | `ShipmentEvent` | Nothing | Nothing |
| `aianalyses` | `AIAnalysis` | Nothing | Nothing |

`seed.js` deletes the existing shipments and vendors before importing.

## External integrations

| Service | Status |
| --- | --- |
| Google Gemini | Backend code exists, but the configured model is shut down |
| Open-Meteo | Not in the repository |
| OSRM | Not in the repository. It routes roads only, so it will not cover the 10 sea and air legs |
| Traffic | Not in the repository |
| Google Routes | Not in the repository, and its billing was cancelled |

## Testing

| Check | Result |
| --- | --- |
| `node backend/test-gemini.js` | 3 of 3 pass. Covers missing input and a missing key |
| `node backend/test-normalizer.js` (unmerged branch) | 14 of 14 pass |
| `npm run build` in `frontend/` | Passes, with a 682 kB bundle warning |
| `npx eslint .` in `frontend/` | 9 errors, 1 warning |
| `npm audit` | Backend: 9 (3 critical, 2 high). Frontend: 19 (2 critical, 11 high) |
| Test runner, end-to-end tests, CI | None. Neither check script returns a failing exit code when a check fails |

## Repositories

`Anishj2029/optichani.AI` and `Anishj2029/OptiChain-AI` share the same history. `OptiChain-AI`
contains nothing that is missing here. Commit `3ff263c` (the normalizer) is on
`recovery/import-optichain` in both repositories, but not on `main`, and it merges without
conflicts. Pick one repository and archive the other.
