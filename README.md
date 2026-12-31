# OptiChain.ai

A supply-chain monitoring dashboard for manufacturers. It shows shipments and delays as they arrive, works out
why a leg is late and how sure that is, and scores vendors from their deliveries.

The project is in development. Shipments and vendors are sample data for now, stored in MongoDB.

| Read this | For |
| --- | --- |
| [docs/DEMO.md](docs/DEMO.md) | The demo, step by step |
| [docs/ACCURACY.md](docs/ACCURACY.md) | How often it is right about a cause, and how far to trust that |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the parts fit together |
| [docs/API.md](docs/API.md) | Every route, and how carriers send events |
| [ROADMAP.md](ROADMAP.md) | The plan, and the reasons behind the design |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | The audit that the project started from, and what changed since |

## Start it with one command

With [Docker](https://www.docker.com/):

```bash
docker compose up --build
```

Open <http://localhost:5173>, choose **Sign up** and create an account. The data is kept when you stop it. Put
`docker compose exec backend` before the commands below that start with `npm run`, such as:

```bash
docker compose exec backend npm run set-role -- you@example.com Admin
```

`docker compose down --volumes` removes everything, including your accounts.

## Set it up without Docker

Do this to work on the code. You need:

- Node.js 22.22.2 or newer (`node -v` shows yours)
- MongoDB, by any one of these:
  - [Docker](https://www.docker.com/): `docker run -d --name optichain-mongo -p 27017:27017 mongo:8`
  - [MongoDB Community Server](https://www.mongodb.com/try/download/community) installed on your computer
  - A free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster

### 1. Start the backend

```bash
cd backend
npm ci
npm run setup
```

`npm run setup` creates `backend/.env` with random secrets. If you use Atlas, open that file and set
`MONGO_URI` to its connection string. Then:

```bash
npm run seed
npm run dev
```

`npm run seed` loads the sample shipments and vendors. You need it once; running it again resets them.
The backend is ready when you see `MongoDB Connected`.

### 2. Start the dashboard

In a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>, choose **Sign up** and create an account.

To use **Reset Demo**, make yourself an Admin: run this in `backend/`, then refresh the dashboard.

```bash
npm run set-role -- you@example.com Admin
```

### 3. See the demo

Four delays arrive 5, 15, 30 and 50 seconds after the first signed-in dashboard connects. They are saved, so they
are still there after you refresh the page or restart the backend. **Reset Demo** clears them, restores
the sample records and plays the delays again. To send your own, run this in `backend/`:

```bash
npm run send-delay -- SH-005 SH-005-L1 3 weather
```

Press **Why late?** on a delayed shipment to see how likely each cause is, the evidence for and against it, how the
answer changed as evidence arrived, and what to do.

## Settings

| Variable | File | Required | Purpose |
| --- | --- | --- | --- |
| `MONGO_URI` | `backend/.env` | Yes | Database address |
| `JWT_SECRET` | `backend/.env` | Yes | Signs login tokens. Changing it signs everyone out |
| `WEBHOOK_SECRET` | `backend/.env` | For the webhook | Shared with carriers, who sign their events with it |
| `FRONTEND_ORIGIN` | `backend/.env` | No | Dashboard address allowed to call the API. Defaults to `http://localhost:5173` |
| `TRUST_PROXY` | `backend/.env` | Behind a proxy | Number of proxies, so rate limits count real visitors |
| `RECORDED_ANSWERS` | `backend/.env` | No | `true` uses saved answers instead of the internet services |
| `PORT` | `backend/.env` | No | Backend port. Defaults to 3001 |
| `VITE_BACKEND_URL` | `frontend/.env.local` | No | Backend address. Defaults to `http://localhost:3001` |

Every `VITE_` value ends up in the browser, so never put a secret in one.

## Analysis pipeline

For every carrier event, the backend collects evidence in the background: what the carrier said, the weather
in the hours before, waves for ships, the normal driving time for trucks, and public holidays where goods are
waiting. It turns that into signals: questions answered with yes, no or unknown. From those it finds delays,
scores the risk of each shipment and works out why a leg is late, which the dashboard shows. To see each step,
run this in `backend/`:

```bash
npm run simulate -- SH-004-L2 stopped # a ship that has not moved for 6 hours
npm run pipeline -- signals SH-004    # what that means: yes, no or unknown, and why
npm run pipeline -- risk SH-004       # the score, what it is made of, and how it developed
npm run pipeline -- cause             # why each late leg is late, and what speaks for and against it
npm run pipeline -- evidence          # what is known, waiting or unavailable
npm run pipeline -- log               # everything that happened, in order
npm run pipeline -- log SH-003        # the same for one shipment
```

The simulator sends positions and statuses through the signed webhook. Name a leg, a shipment or `all`, and
`moving` (the default), `stopped` or `arrived`. After `stopped` you can give the hours it stood still. Each leg can be played once. `npm run seed` or **Reset Demo**
clears the journeys.

If you set up the project before Phase 7, run `npm run seed` once. It adds the past deliveries that vendor scores
are counted from. Until then, the scorecards say "too few legs".

### Delays and risk

To see a delay that no carrier reported, open the dashboard and run:

```bash
npm run simulate -- SH-003-L1 stopped
```

The truck stands still, falls behind its timetable, and the shipment turns "delayed". A delay reported by a
carrier always stays as reported. One found by OptiChain is taken back if the goods catch up.

The score goes from 0 to 100: medium from 30, high from 60. Open a shipment to see what it is made of. When a
factor is unknown, the others count for more. When less than half is known, there is no score. The weights and
limits are in `backend/pipeline/engines/risk/settings.js`.

### Causes

For every late leg, the app works out how likely each cause is: weather, breakdown, customs, congestion, the
carrier's own operations, or something else. It uses fixed probabilities and Bayes' theorem, not a language
model. It names a cause only from 60%, and only when two independent sources point to it. One of them, other
than the carrier, must do so clearly, so the carrier's word is never enough.

To see it disagree with a carrier, start from `npm run seed`, then:

```bash
npm run pipeline -- outage open-meteo on
npm run simulate -- SH-003-L1 stopped
npm run send-delay -- SH-003 SH-003-L1 3 weather
npm run pipeline -- cause SH-003      # not enough evidence, because the weather is unknown
npm run pipeline -- outage open-meteo off
```

The weather service is tried again after a minute or two. If the weather was normal, a storm is no longer likely, and a
breakdown is. That is still not enough to name it, because weather services miss about one storm in four. A message from
the truck settles it:

```bash
npm run send-fault -- SH-003 SH-003-L1 "Gearbox failure"
```

Earlier answers are kept. **Why late?** shows them all.

The probabilities, with a reason for each, are in `backend/pipeline/engines/rootCause/tables.js`. They are
estimates: the sample data has too few past delays to learn from.

The suggestion for each cause is in `actions.js` in the same folder.

`npm run accuracy` measures how often the engine is right. [docs/ACCURACY.md](docs/ACCURACY.md) has the results.

### Vendor scores

Every number on **Vendor Scorecards** is counted from delivery records, and a click shows those records. A leg
counts once it has arrived, or as soon as it is late.

- Late means by an hour or more.
- Its own fault means a breakdown or the carrier's own operations. It is a share of the late legs whose cause is
  known. The cause is the one that OptiChain found, not the one that the carrier gave.
- A trend compares the two halves of the period. It says "improving" or "declining" only when the difference is
  clearly more than chance.
- With fewer than 5 legs there is no percentage.

The past deliveries are made-up sample records, and are marked as such. `backend/services/sampleHistory.js` makes
them from the figures in `backend/data/Vendors.json`. The rules are in `backend/services/vendorScores.js`.

### Without internet

Set `RECORDED_ANSWERS=true` in `backend/.env` and restart the backend. It then uses answers saved from the real
services. Weather and waves are always those of 30 December 2026, and holidays those of 2027. Everything that
comes from a recording is marked as such.

### When a service fails

To see how the pipeline copes:

```bash
npm run pipeline -- outage open-meteo on
npm run send-delay -- SH-005 SH-005-L1 3 weather
npm run pipeline -- outage open-meteo off
```

`open-meteo` can also be `open-meteo-marine`, `osrm`, `nager-date` or `official-holidays`. The others carry on.
The weather service is blocked after 3 failures, and the missing fact waits. A test call goes out after 1
minute, then after 2, 4, 8 and 15 minutes. When it works, the weather is fetched for the time of the delay.
**Data Sources** on the dashboard shows this as it happens.

Each folder in `backend/pipeline/` is one layer, and a test keeps them apart. The
[roadmap](ROADMAP.md#the-pipeline) describes the design.

The limits behind the signals, such as wind of 62 km/h for a ship, are in `backend/pipeline/signals/limits.js`
with the reason for each.

### Services used

None needs a key. Weather and waves are by [Open-Meteo.com](https://open-meteo.com/), free for non-commercial
use. Routes are by [OSRM](https://project-osrm.org/), with data by
[OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Holidays are by
[Nager.Date](https://date.nager.at/). It does not have India, the UAE or Sri Lanka, so theirs are copied from
government lists into `backend/pipeline/sources/officialHolidays.json`. Add India's list there each year.

## Roles

| Role | Can do |
| --- | --- |
| Operations User (every new account) | See shipments, causes, vendor scores, data sources and the live feed |
| Logistics Manager | The same for now |
| Admin | All of that, and reset the demo |

Roles are changed only with `npm run set-role`, by someone with access to the server.

## Tests

```bash
cd backend && npm test
cd frontend && npm run lint && npm test && npm run build
cd e2e && npm ci && npx playwright install chromium && npm test    # the demo, in a real browser
```

The backend and browser tests need MongoDB running. They use their own databases, never `MONGO_URI`. Set
`TEST_MONGO_URI` or `E2E_MONGO_URI` if yours is not at `mongodb://127.0.0.1:27017`. No test uses
the internet. GitHub runs the same checks on every pull
request, and starts the app with Docker.

## Common problems

| What you see | What to do |
| --- | --- |
| Backend repeats `MongoDB not available, trying again` | Start MongoDB. The backend connects by itself |
| Backend stops with `MONGO_URI is not set` | Run `npm run setup` in `backend/` |
| Backend stops with `JWT_SECRET is missing or is a published example value` | Run `npm run setup` in `backend/` |
| Dashboard says "Your session has ended" | Sign in again. This happens once after `JWT_SECRET` changes |
| Dashboard says "Cannot reach the server" when you sign in | Start the backend. If the dashboard is not at `http://localhost:5173`, set `FRONTEND_ORIGIN` |
| Dashboard says "No shipments yet" | Run `npm run seed` in `backend/`, then press **Refresh** |
| Dashboard says "Could not load your shipments" | Check that the backend and MongoDB are running. The page recovers by itself |
| Scorecards say "Too few legs to judge" | Run `npm run seed` in `backend/`, or choose a longer period |
| Feed says "Reconnecting..." | Check that the backend is running, and that `VITE_BACKEND_URL` matches its port |

## Before you put it online

- Sign-up is open: anyone who finds the address can create an account and see every shipment.
- Serve both parts over HTTPS, and set `FRONTEND_ORIGIN`, `VITE_BACKEND_URL` and `TRUST_PROXY`.
- Run one backend instance. Live feed tickets, rate limits, event order and blocked
  sources are kept in its memory.
