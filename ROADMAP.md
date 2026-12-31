# OptiChain.ai roadmap

The project is built around one goal: working out **why** a shipment is late, and how sure we are.

Phases 0 to 2 finished on 31 December 2026, a month early. That time goes to the root cause engine. The
dates below are targets, not deadlines: this is an ongoing project with no submission date.

| Phase | Dates (2027) | Result |
| --- | --- | --- |
| 0 to 2 | Done | [A stable, secure app that saves its data](#finished-phases) |
| [3. Data pipeline](#phase-3-data-pipeline) | 4 to 17 Jan | The pipeline works end to end with one source, and survives its failure |
| [4. Data sources](#phase-4-data-sources) | 18 to 31 Jan | Enough independent evidence to tell causes apart |
| [5. Delay and risk engine](#phase-5-delay-and-risk-engine) | 1 to 14 Feb | Delays detected and risk scored by fixed rules |
| [6. Root cause engine](#phase-6-root-cause-engine) | 15 Feb to 7 Mar | Every delay gets ranked causes with probabilities |
| [7. Dashboard and scorecards](#phase-7-dashboard-and-scorecards) | 8 to 21 Mar | Users see the cause, the evidence and how the answer changed |
| [8. Accuracy tests and demo](#phase-8-accuracy-tests-and-demo) | 22 to 28 Mar | Measured accuracy, and a demo that runs on demand |
| Buffer | 29 Mar to 4 Apr | Overruns and report writing |

## Working rules

- A phase starts only when the one before it passes its "done when" test.
- One branch and pull request per task group. No direct pushes to `main`.
- Each phase adds tests for what it builds.
- Rules and probabilities decide risk and cause. No language model does.
- Keep the current stack and screens. Change the architecture only with a written reason.

## The pipeline

```mermaid
flowchart TD
  S["1. Sources<br/>carrier events, weather, sea state,<br/>routes, holidays, traffic"] --> G
  G["2. Gateway<br/>time limits, retries, blocking"] --> E
  E["3. Evidence store<br/>one format, including what is missing"] --> N
  N["4. Signals<br/>yes, no or unknown"] --> R["5. Delay and risk engine<br/>What may go wrong?"]
  N --> C["6. Root cause engine<br/>Why did it go wrong?"]
  R --> D["7. Dashboard"]
  C --> D
  E -. "fill gaps when a source returns" .-> G
  G --> L[("Event log")]
  E --> L
  R --> L
  C --> L
```

### Layers

Each layer is a folder in `backend/pipeline/`. It reads only what the layer above it stored.

| Layer | Folder | Takes | Gives | Must not |
| --- | --- | --- | --- | --- |
| Sources | `sources/` | A moment on a leg | What to ask, and the answer | Touch the database, or retry |
| Gateway | `gateway/` | A request for a fact | An answer, or the reason there is none | Know what the fact means |
| Evidence store | `evidence/` | Raw answers and carrier events | Evidence records | Call a source directly |
| Signals | `signals/` | Evidence for one leg and time | Yes, no or unknown for each signal | Guess when evidence is missing |
| Delay and risk engine | `engines/risk/` | Signals, progress and the timetable | Delay, and a score with its factors | Touch the database or network |
| Root cause engine | `engines/rootCause/` | Signals and the probability tables | Probability of each cause | Touch the database or network |
| Results | `results/` | The answer of an engine | A saved version, and the status of each leg | Change what a carrier reported |
| Event log | `log/` | What every layer did | An ordered history | Change or delete an entry |

Two small folders sit beside them: `shared/` has the error types, distances and the web request helper, and `control/` the
test outage switch. `pipeline/index.js` connects the layers, and is the only file the rest of the app imports.

An automated test reads the imports and fails if one layer reaches into another. All layers run in the
existing backend process. Separate services would add work without making the answer any better.

### Evidence record

| Field | Example |
| --- | --- |
| `evidenceId` | `ev-4f0c...`, made from what the fact is about, so it is never stored twice |
| `kind`, `source` | `weather`, `open-meteo` |
| `shipmentId`, `legId` | `SH-003`, `SH-003-L2` |
| `observedFor` | The time and place the fact describes, and whether the place was reported or estimated |
| `request` | What the source needs to answer, so that it can be asked later |
| `fetchedAt` | When we got it |
| `value` | `{ "max_wind_kmh": 12, "precipitation_mm": 0 }`, the worst of the 6 hours before |
| `reliability` | `measured`, `modelled` (such as weather), `reported`, `published` (an official list) or `recorded` (replayed for a demo) |
| `status` | `ok`, `waiting` (will be fetched later) or `unavailable` (never will be) |

### Signals

A signal answers one question about a leg at one moment. It says yes, no or unknown, why, and which evidence it
used.

| Signal | Legs | "Yes" means | "No" needs |
| --- | --- | --- | --- |
| `bad_weather` | All | A limit was reached in the hours before | A value for every limit, at a place we are sure of |
| `rough_sea` | Sea | Waves of 4 m or more | The same |
| `holiday` | All | A national holiday where the goods are waiting | A complete list, or goods reported under way |
| `stopped_on_the_way` | Road, sea | In the same place for 3 hours, away from both ends | A different place within the last 3 hours |
| `waiting_at_an_end` | All | At the start or end of the leg | Reported on the way |
| `behind_schedule` | All | Behind by an hour and by a tenth of the planned time | A reported position |
| `schedule_too_short` | Road | Even a car on an empty road needs longer | The normal driving time |
| `fault_reported`, `traffic_reported` | All, road | The carrier reported one in the last day | Never: not reported is unknown |
| `claims_weather`, `_breakdown`, `_customs`, `_congestion` | All | The carrier gives this reason | The carrier gives another reason |

- The limits, each with its reason, are in `signals/limits.js`. `accuracy/realStorms.js` checks the weather ones against real storms.
- Signals are worked out from the evidence whenever they are read, and are not stored. A gap that is filled
  therefore changes them by itself. Phase 6 saves the ones each result used.
- An estimated position is good enough for a truck, but not for a ship at sea.
- Progress compares the shortest distance to each end of the leg. For ships on winding routes this is rough: at
  half of the sailing distance from Colombo to Rotterdam, it says 62%.

### When a source fails

1. Each call has a time limit. A failed call is tried again after a short, growing pause.
2. After 3 failures in a row the source is blocked. The others carry on.
3. The fact is stored as `waiting`, and both engines answer with what they have.
4. One test call goes out after 1 minute, then after longer gaps of up to 15 minutes.
5. When the source answers, `waiting` facts are requested for the time of the delay, not the current time.
6. The affected results are calculated again and saved as new versions.

Time-outs, network errors, 5xx answers and 429 (too many requests) count as failures. Other 4xx answers mean
our request is wrong: they are logged as bugs and do not block the source. The `waiting` list is kept in
MongoDB, so it survives a restart. The blocked state is not: after a restart, a source that is still down fails
3 times again and is blocked again.

### How a cause is found

Bayes' theorem, with one row of numbers per signal:

```text
P(cause | signals)  is proportional to  P(cause) x P(signal 1 | cause) x P(signal 2 | cause) x ...
```

The results are scaled to add up to 100%. In this example, with simple numbers, a carrier blames the weather while the weather
service is down. Values are in %.

| What the engine knows | Weather | Breakdown | Customs | Congestion | Other |
| --- | --- | --- | --- | --- | --- |
| Nothing yet | 20 | 20 | 20 | 25 | 15 |
| The carrier says "weather" | 50 | 16 | 9 | 16 | 9 |
| The ship stopped in mid-route | 58 | 32 | 1 | 5 | 4 |
| The weather service returns: skies were clear | 9 | 69 | 3 | 10 | 9 |

Before the weather record arrives, no cause passes 60%, so the answer is "not enough evidence". Afterwards it
is "breakdown", against the carrier's own claim.

<details>
<summary>The example numbers, to use as a unit test</summary>

| | Weather | Breakdown | Customs | Congestion | Other |
| --- | --- | --- | --- | --- | --- |
| P(cause) | 0.20 | 0.20 | 0.20 | 0.25 | 0.15 |
| P(carrier says "weather" given cause) | 0.80 | 0.25 | 0.15 | 0.20 | 0.20 |
| P(stopped in mid-route given cause) | 0.40 | 0.70 | 0.05 | 0.10 | 0.15 |
| P(clear skies given cause) | 0.05 | 0.70 | 0.70 | 0.70 | 0.70 |

</details>

Rules:

- A carrier's stated reason is evidence, not the truth.
- A missing signal is left out of the product. It never counts as "no".
- Each update recalculates from all the evidence. Nothing is counted twice, and the order of arrival does not matter.
- The theorem in this form assumes signals are independent once the cause is known. Signals that move together
  are therefore joined into one: wind and waves are one storm, and a carrier that names a breakdown and also
  reports a fault is one voice. A holiday counts only where goods are waiting.
- A cause is named from 60%, and only if two independent sources point to it, one of them clearly and not the
  carrier. The sources are the carrier's word, the positions, the weather services, the calendar and the route
  service.
- The evidence is that of the moment the delay was reported or found. Weather counts from the day before. A
  stop also counts if it shows only in the day after. For the reason, the carrier's newest word counts.

The starting probabilities differ for road, sea and air. Studies of liner shipping
[since Notteboom (2006)](https://doi.org/10.1057/palgrave.mel.9100148) name port congestion as the main cause of
late ships. For flights, [US figures](https://www.bts.gov/archive/publications/pocket_guide_to_transportation/2017/5_performance/table5_4_text)
put 5% on extreme weather, 23% on the air traffic system, 32% on the airline and 40% on aircraft that came in late.
A study for India's road ministry found trucks
[waiting up to a day each to load and unload](https://www.newsbytesapp.com/news/business/trucking-delays-on-highways-prompt-government-intervention/story).
All other numbers are estimates, each with a reason in `engines/rootCause/tables.js`.

### Data sources

| Source | Tells us | Legs | Past dates | Watch out for |
| --- | --- | --- | --- | --- |
| Carrier webhook | Position, status, stated reason | All | Not needed | The stated reason may be wrong |
| [Open-Meteo weather](https://open-meteo.com/en/docs) | Wind, rain, visibility | All | Yes | Non-commercial use, up to 10,000 calls a day, with attribution |
| [Open-Meteo marine](https://open-meteo.com/en/docs/marine-weather-api) | Wave height | Sea | Yes | Less accurate near the coast. No values on land or in the Suez Canal |
| [OSRM](https://project-osrm.org/) | Road distance and normal driving time | Road | Not needed | A public demo server: one request a second, and answers are kept. Times are for cars |
| [Nager.Date](https://github.com/nager/Nager.Date) | Public holidays | Where goods wait | Yes | Has no India, UAE or Sri Lanka. "No holiday" is trusted for Germany, France and the Netherlands only |
| Official lists, in the code | Public holidays in India, the UAE and Sri Lanka | Where goods wait | Yes | Complete for India in 2027. For the UAE and Sri Lanka, fixed dates only. State holidays are left out |
| [GDELT news](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/) (optional) | Strikes, port closures | Ports | Last 3 months | News matches can be off-topic, so count them as weak evidence |
| [TomTom traffic](https://developer.tomtom.com/pricing) (optional) | Road congestion now | Road | No | A gap cannot be filled later. Needs a key |

## Phase 3: data pipeline

- [x] Define the evidence record and check every record against it
- [x] Build the event log: added to, never edited
- [x] Build the gateway: time limits, retries, and blocking after 3 failures in a row
- [x] Keep the `waiting` list in MongoDB, and fill gaps when a source returns
- [x] Add origin and destination coordinates to every leg
- [x] Connect Open-Meteo weather as the first source
- [x] Record existing carrier events as evidence too, without changing the webhook
- [x] Add the test that keeps the layers apart

**Done when** weather is switched off, the app carries on, and the gap is filled for the right time once weather
returns, with every step in the event log.

## Phase 4: data sources

- [x] Build a simulator that sends position and status events through the signed webhook
- [x] Connect marine weather, OSRM and public holidays, each as one file in `sources/`
- [x] Use great-circle distance for sea and air progress
- [x] Turn evidence into signals: yes, no or unknown, with the limits written down
- [x] Record real answers from each source, so tests and the demo run without internet
- [x] Add India's official holiday list, because Nager.Date does not have India
- [ ] Optional: GDELT news and TomTom traffic. Left out for now

**Done when** any one source can be switched off without affecting the others, and all 20 sample legs produce
signals.

## Phase 5: delay and risk engine

- [x] Detect delays by comparing expected progress and ETA with the promised ETA
- [x] Pass a delay on to later legs, allowing for slack between them
- [x] Calculate a 0 to 100 risk score before a delay happens, as a pure function that returns its factors
- [x] Store each score with its inputs, and score again when a signal changes or a gap is filled
- [x] Show the score and its factors on the shipment card
- [x] Unit-test boundaries, missing data and repeatability

How a delay is found: the part of the leg still to go is expected to take as long as planned, or as long as an
empty road needs if that is more. If the arrival is then late by an hour and by a tenth of the planned time, the
leg is delayed.

- A delay passes to the next leg after taking off the slack: the time between the two promised arrivals, less
  the handover and the journey.
- A leg past its promised arrival without news is "at risk", not "delayed", because the arrival may only be
  unreported.
- What a carrier reported is never changed. What the engine found is taken back if the goods catch up.

Starting weights. They are estimates: nothing measures yet how good the score is.

| Factor | Weight |
| --- | --- |
| Expected delay. A leg that is delayed gives at least 30 | 40 |
| Weather and sea state | 20 |
| Carrier history | 20 |
| Stops, faults and traffic | 10 |
| Later legs affected | 10 |

The score judges the most delayed leg. Without a delay, it judges the leg under way.

A missing factor is left out and named, and the others count for more. With less than 50 of the 100 points
known there is no score. A new version is saved when the score, a factor or an expected delay changes. All
numbers are in `engines/risk/settings.js`.

**Done when** a shipment turns "delayed" from simulated movement alone, with no scripted delay message.

## Phase 6: root cause engine

- [x] Fix the list of causes: weather, breakdown, customs, congestion, carrier operations, other
- [x] Write the probability tables for road, sea and air, with a reason for every number
- [x] Combine them with Bayes' theorem in a pure function, starting from the unit test above
- [x] Join signals that move together, so one storm is not counted twice
- [x] Answer "not enough evidence" below 60%, or with fewer than two independent sources
- [x] Recalculate when evidence arrives, and save each result as a new version with the evidence IDs it used
- [x] Explain each result in plain sentences built from the evidence for and against it
- [x] Change the analysis route to take a shipment and leg ID only, and read the rest from the database

The sample data has only 8 past incidents, too few to learn probabilities from. The starting values are
informed estimates, and the report should say so.

**Done when** these five cases give the right cause, and the second changes its answer when the weather
service returns:

1. A real storm on the route
2. A claimed storm with clear skies in the weather record
3. A vehicle or vessel breakdown
4. A customs hold
5. Too little evidence, which must not produce a confident answer

## Phase 7: dashboard and scorecards

- [x] Replace the analysis panel: causes with probabilities, and the evidence for and against each
- [x] Show the history of a result: what arrived, and what it changed
- [x] Show the health of each source: working, blocked, or catching up
- [x] Calculate on-time rate, average delay, fault rate and trend from stored delays and causes
- [x] Remove the score changes from the `SET_BLAME` reducer (bug 6)
- [x] Add filters for period and transport mode, and a list of the shipments behind each number
- [x] Suggest an action for each cause
- [x] Remove Gemini: its service, routes, settings, tests and buttons, and the `AIAnalysis` model

**Why Gemini went.** The engine already produces the cause, the probability and the evidence, and Phase 6 turns
them into sentences. That text is free, works offline and cannot invent a reason. If freer wording is wanted
later, it can be added after the engine without changing any result.

**How a vendor is scored.** One record is one leg: finished, or late already. The scores are counted on every
request and never stored, so they cannot differ from their records. The sample vendors used to come with ready-made percentages.
Those are now the recipe for 666 made-up past legs, each marked as a sample. The carrier factor of the risk score
uses the same count, without the shipment that is being scored.

**Done when** no Gemini code is left, and every number on the screen can be traced to the records behind it.

## Phase 8: accuracy tests and demo

- [x] Write labelled delay scenarios separately from the engine's probability tables, so the test is fair
- [x] Measure how often the engine finds the right cause, compared with believing the carrier
- [x] Repeat with each source switched off, to show how accuracy falls
- [x] Check calibration: answers given at 70% should be right about 70% of the time
- [x] Check the weather limits against real storms
- [x] Add a browser test covering login, delay, risk, cause and scorecard
- [x] Prepare a one-command setup with Docker Compose
- [x] Write the demo script, record a backup video and rehearse twice
- [x] Finish the architecture diagram and API reference

The results are in [docs/ACCURACY.md](docs/ACCURACY.md). In short: on 1800 simulated delays, the engine is right in 86%
of the causes it names, against 71% for the carriers' own reasons. It names one in about a third of the delays.

The real storms changed one number in the tables. Weather services miss about one storm in four, so clear skies alone
no longer name a breakdown against the carrier's word. Case 2 of Phase 6 now needs one more sign, such as a fault message.

The rehearsals are done by a browser that follows [docs/DEMO.md](docs/DEMO.md). Practise it yourself as well.

**Done when** two full rehearsals in a row finish without a fault, and the accuracy figures can be reproduced
with one command.

## After Phase 8

None of this is planned yet. In order of how much it would add:

1. Compare the engine with real delays whose cause is known, and set the tables from them
2. Close sign-up, and give each company its own data, before the app goes online
3. Better weather for fog and cloudbursts, such as airport observations. These are the storms that were missed
4. Traces of the carrier's own mistakes, such as loading times. That is the engine's weakest cause

## If time runs short

Phases 3, 5 and 6 are the core. Cut in this order:

1. News and live traffic (Phase 4, already optional)
2. Scorecard filters and drill-down (Phase 7)
3. OSRM routes; use great-circle distance for every leg (Phase 4)
4. Suggested actions (Phase 7)

Keep the accuracy tests in Phase 8. They are the strongest evidence in the final report.

## Open decisions

- [x] Submission date: there is none. This is an ongoing project
- [x] Whether to remove Gemini: yes, removed in Phase 7
- [ ] What a Logistics Manager can do that an Operations User cannot
- [ ] Which repository is official: `optichani.AI` or `OptiChain-AI`
- [ ] Whether the app will be hosted online. If so, sign-up must be closed to strangers first

## Finished phases

Bug numbers refer to [PROJECT_STATUS.md](PROJECT_STATUS.md).

### Phase 0: stable base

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

### Phase 1: saved data

- [x] Add incidents to `Vendor`, and `at_risk`, delay hours, reason and severity to `Shipment` legs (bugs 10, 11)
- [x] Add `eventId` (unique), severity, location and `observedAt` to `ShipmentEvent`
- [x] Fix `seed.js`, make its dates relative to today, and keep one copy of the sample data, in `backend/data/`
- [x] Add `GET /api/shipments`, `/api/shipments/:id`, `/api/vendors` and `/api/events`
- [x] Save each event, update the shipment, then broadcast. Ignore a repeated `eventId`
- [x] Load `AppContext` from the API, and reload it when SSE reconnects
- [x] Keep retrying when MongoDB is down, and report it in `/status` (bug 12)

**Done when** a delay is still there after refreshing the page and restarting the server.

### Phase 2: secure access

- [x] Apply `protect` to the data, analysis and reset routes (bug 8)
- [x] Authenticate `/events`. `EventSource` cannot send an authorization header, so it uses a short-lived ticket
- [x] Enforce roles, with reset limited to Admin
- [x] Require a signed key on `/webhook`
- [x] Add rate limits, and restrict CORS to the frontend's address
- [x] Check the token with `/api/auth/profile` when the app loads (bug 14)

**Done when** automated tests show every protected route refusing requests without a valid login or key.
