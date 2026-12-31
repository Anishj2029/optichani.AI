# OptiChain.ai roadmap

Eight phases from 4 January to 28 March 2027, then a buffer week to 4 April. The total is about 190
hours, or 16 a week across the team. The dates assume no fixed submission deadline. The findings
behind this plan are in [PROJECT_STATUS.md](PROJECT_STATUS.md); bug numbers refer to that file.

| Phase | Dates | Hours | Result |
| --- | --- | --- | --- |
| [0. Stable base](#phase-0-stable-base) | 4 to 10 Jan | 16 | Installs, starts and survives bad input |
| [1. Saved data](#phase-1-saved-data) | 11 to 24 Jan | 30 | MongoDB is the single source of truth |
| [2. Secure access](#phase-2-secure-access) | 25 to 31 Jan | 16 | Only signed-in users and known carriers get in |
| [3. Delay and risk engine](#phase-3-delay-and-risk-engine) | 1 to 14 Feb | 32 | Delays detected and risk scored by fixed rules |
| [4. Weather, routes and traffic](#phase-4-weather-routes-and-traffic) | 15 to 28 Feb | 28 | Live outside data feeds the score |
| [5. Root cause and Gemini](#phase-5-root-cause-and-gemini) | 1 to 14 Mar | 30 | Causes ranked from evidence, explained by Gemini |
| [6. Scorecards](#phase-6-scorecards) | 15 to 21 Mar | 18 | Scores calculated from stored records |
| [7. Testing and demo prep](#phase-7-testing-and-demo-prep) | 22 to 28 Mar | 20 | The full story runs on demand |
| Buffer | 29 Mar to 4 Apr | - | Overruns and report writing |

## Working rules

- A phase starts only when the one before it passes its "done when" test.
- One branch and pull request per task group. No direct pushes to `main`.
- Each phase adds tests for what it builds.
- Rules decide risk and cause. Gemini explains them and never sets a score.
- Keep the current stack and screens. Change the architecture only with a written reason.

## Phase 0: stable base

- [x] Send one response per request in `authMiddleware.js`, and add an Express error handler (bug 1)
- [x] Handle a missing `reason` in `LiveFeed.jsx`, and add a React error boundary (bug 2)
- [x] Regenerate `frontend/package-lock.json`, and apply `npm audit fix` in both folders (bug 3)
- [x] Read the Gemini model from `GEMINI_MODEL`, and default to a current Flash model (bug 4)
- [x] Restore the Reset button and the styles lost from `App.css` (bug 5)
- [x] Ignore `role` at sign-up, and validate sign-up and login input (bugs 7, 15)
- [x] Merge the normalizer after fixing how it maps event types and requires `leg_id` (bug 9)
- [x] Use `VITE_BACKEND_URL` for SSE, and provide `sseStatus` (bug 13)
- [x] Replace the two check scripts with a test runner, and add GitHub Actions for lint, build and tests
- [x] Write a root README, and document `VITE_BACKEND_URL`

**Done when** a teammate can clone the repository, follow the README and see the demo in 15 minutes,
with all checks passing.

## Phase 1: saved data

- [x] Add incidents to `Vendor`, and `at_risk`, delay hours, reason and severity to `Shipment` legs (bugs 10, 11)
- [x] Add `eventId` (unique), severity, location and `observedAt` to `ShipmentEvent`
- [x] Fix `seed.js`, make its dates relative to today, and keep one copy of the sample data, in `backend/data/`
- [x] Add `GET /api/shipments`, `/api/shipments/:id`, `/api/vendors` and `/api/events`
- [x] Save each event, update the shipment, then broadcast. Ignore a repeated `eventId`
- [x] Load `AppContext` from the API, and reload it when SSE reconnects
- [x] Keep retrying when MongoDB is down, and report it in `/status` (bug 12)

**Done when** a delay is still there after refreshing the page and restarting the server.

## Phase 2: secure access

- [x] Apply `protect` to the data, analysis and reset routes (bug 8)
- [x] Authenticate `/events`. `EventSource` cannot send an authorization header, so it uses a short-lived ticket
- [x] Enforce roles, with reset limited to Admin
- [x] Require a signed key on `/webhook`
- [x] Add rate limits, and restrict CORS to the frontend's address
- [x] Check the token with `/api/auth/profile` when the app loads (bug 14)

**Done when** automated tests show every protected route refusing requests without a valid login or key.

## Phase 3: delay and risk engine

- [ ] Build a simulator that posts position and status events to the real webhook
- [ ] Add `delayService.js`: compare expected progress and ETA with the promised ETA
- [ ] Pass a delay on to later legs, allowing for slack between them
- [ ] Add `riskService.js`: a pure function that returns a 0 to 100 score and its factors
- [ ] Store each score with its inputs, and show the factors on the shipment card
- [ ] Unit-test boundaries, missing data and repeatability

Proposed starting weights, to be tuned against test scenarios:

| Factor | Weight |
| --- | --- |
| ETA deviation | 40 |
| Weather on the route | 20 |
| Carrier history | 20 |
| Traffic or route deviation | 10 |
| Later legs affected | 10 |

When a signal is missing, scale up the other weights and report which signal was unavailable. Weather
and route inputs arrive in Phase 4, so the engine must work without them from the start.

**Done when** a shipment turns "delayed" from simulated movement alone, with no scripted delay message.

## Phase 4: weather, routes and traffic

- [ ] Add origin and destination coordinates to every leg
- [ ] Add `weatherService.js` using Open-Meteo, for current and past weather at the shipment's position
- [ ] Add `routeService.js` using OSRM for road legs, and great-circle distance for sea and air
- [ ] Add caching, timeouts and recorded-data fallback to each service
- [ ] Optional: add TomTom traffic for road legs

Limits to design for:

- [Open-Meteo](https://open-meteo.com/en/terms) is free for non-commercial use up to 10,000 calls a day, and needs attribution.
- OSRM's public server is a demo service with no uptime promise, so cache its routes.
- [TomTom](https://developer.tomtom.com/pricing) has a free daily allowance and asks for no card. Check the current limit before starting.

**Done when** the risk score changes with live weather, and the demo still runs with the network off.

## Phase 5: root cause and Gemini

- [ ] Add `evidenceService.js`: collect events, weather, route and carrier record for a delay, each with an ID
- [ ] Add `rcaService.js`: rank likely causes by fixed rules, including "not enough evidence"
- [ ] Change the analysis route to take a shipment and leg ID, and load everything else from the database
- [ ] Ask Gemini for structured JSON that cites evidence IDs, and reject claims without a valid ID
- [ ] Save results to `AIAnalysis`, reuse them while fresh, and show the rule-based result if Gemini fails

**Done when** these five test cases give the right cause:

1. A real storm on the route
2. A claimed storm with clear skies in the weather record
3. A vehicle or vessel breakdown
4. A customs hold
5. Too little evidence, which must not produce a confident verdict

## Phase 6: scorecards

- [ ] Calculate on-time rate, average delay, fault rate and trend with database queries
- [ ] Remove the score changes from the `SET_BLAME` reducer (bug 6)
- [ ] Add filters for period and transport mode, and a list of the shipments behind each number
- [ ] Add recommended actions to the dashboard, based on risk and cause

**Done when** every number on a scorecard can be traced to the shipments behind it.

## Phase 7: testing and demo prep

- [ ] Add a browser test covering login, delay, risk, analysis and scorecard
- [ ] Measure detection precision and recall on labelled scenarios, for the report
- [ ] Deploy, or prepare a one-command local setup with Docker Compose
- [ ] Write the demo script, record a backup video and rehearse twice
- [ ] Finish the architecture diagram and API reference

**Done when** two full rehearsals in a row finish without a fault.

## If time runs short

Phases 0, 1, 3 and 5 are the core of the project. Cut in this order:

1. Live traffic data (Phase 4, already optional)
2. Scorecard filters and drill-down (Phase 6)
3. Public deployment; run the demo locally instead (Phase 7)
4. OSRM routing; use great-circle distance for every leg (Phase 4)

Do not put the app online without the login checks and webhook key from Phase 2.

## Open decisions

- [ ] College submission date
- [ ] Team size and weekly hours (the plan assumes 16 in total)
- [ ] Which repository is official: `optichani.AI` or `OptiChain-AI`
- [ ] Whether the app will be hosted online. If so, whether sign-up stays open to anyone
- [ ] What a Logistics Manager can do that an Operations User cannot
