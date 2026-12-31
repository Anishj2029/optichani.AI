# OptiChain.ai

A supply-chain monitoring dashboard for manufacturers. It shows shipments, delays as they arrive, and
vendor performance, and uses Google Gemini to analyse delays.

The project is in development. Shipments and vendors are sample data for now, stored in MongoDB.
[PROJECT_STATUS.md](PROJECT_STATUS.md) lists what is real and what is simulated, and
[ROADMAP.md](ROADMAP.md) has the plan.

## Set up

You need:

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

**AI Analysis** needs a Gemini key from [Google AI Studio](https://aistudio.google.com/apikey). Put it
in `backend/.env` as `GEMINI_API_KEY` and restart the backend.

## Settings

| Variable | File | Required | Purpose |
| --- | --- | --- | --- |
| `MONGO_URI` | `backend/.env` | Yes | Database address |
| `JWT_SECRET` | `backend/.env` | Yes | Signs login tokens. Changing it signs everyone out |
| `WEBHOOK_SECRET` | `backend/.env` | For the webhook | Shared with carriers, who sign their events with it |
| `FRONTEND_ORIGIN` | `backend/.env` | No | Dashboard address allowed to call the API. Defaults to `http://localhost:5173` |
| `TRUST_PROXY` | `backend/.env` | Behind a proxy | Number of proxies, so rate limits count real visitors |
| `GEMINI_API_KEY` | `backend/.env` | No | Turns on AI analysis |
| `GEMINI_MODEL` | `backend/.env` | No | Gemini model. Defaults to `gemini-3.8-flash` |
| `PORT` | `backend/.env` | No | Backend port. Defaults to 3001 |
| `VITE_BACKEND_URL` | `frontend/.env.local` | No | Backend address. Defaults to `http://localhost:3001` |

Every `VITE_` value ends up in the browser, so never put a secret in one.

## Roles

| Role | Can do |
| --- | --- |
| Operations User (every new account) | See shipments, vendors and the live feed, and run AI analysis |
| Logistics Manager | The same for now |
| Admin | All of that, and reset the demo |

Roles are changed only with `npm run set-role`, by someone with access to the server.

## API

| Route | Who can call it | What it does |
| --- | --- | --- |
| `POST /api/auth/register`, `/login` | Anyone | Creates an account or signs in. Returns a token that lasts 30 days |
| `GET /api/auth/profile` | Signed in | Your name, email and role |
| `GET /api/shipments`, `/api/shipments/:id` | Signed in | All shipments with their legs, or one |
| `GET /api/vendors` | Signed in | All vendors |
| `GET /api/events` | Signed in | Events, newest first. Filters: `shipment_id`, `kind=delay`, `limit` (1 to 200, default 50) |
| `POST /api/analyze/...` | Signed in | AI analysis |
| `POST /api/auth/stream-ticket` | Signed in | A ticket for the live feed. It works once, within 30 seconds |
| `GET /events?ticket=...` | Ticket holder | Live feed of events |
| `POST /webhook` | Carriers, with a signature | Saves an event and sends it to open dashboards |
| `POST /reset` | Admin | Restores the sample records and restarts the demo. Other records are left alone |
| `GET /status` | Anyone | Whether the backend is running and the database is connected |

"Signed in" routes need the header `Authorization: Bearer <token>`. A missing or bad login answers 401, a
role that is not allowed 403, and too many requests 429.

### Sending events

`POST /webhook` needs `shipment_id`. A delay also needs `leg_id` and `delay_hours`, and can have `reason`,
`severity`, `message` and `downstream_legs_at_risk`. Send your own `eventId` if you might send an event
twice: a repeat answers `"status": "duplicate"` and changes nothing. An unknown shipment or leg answers 404.

Each request must be signed with `WEBHOOK_SECRET`:

| Header | Value |
| --- | --- |
| `X-Webhook-Timestamp` | The time now, in seconds since 1970. It must be within 5 minutes of the server's clock |
| `X-Webhook-Signature` | HMAC-SHA256 of `<timestamp>.<request body>`, in hex |

`backend/scripts/send-delay.js` is a working example.

## Tests

```bash
cd backend && npm test
cd frontend && npm run lint && npm test && npm run build
```

The backend tests need MongoDB running. They create their own databases, delete them afterwards and never
use `MONGO_URI`. Set `TEST_MONGO_URI` if yours is not at `mongodb://127.0.0.1:27017`. No test needs a
Gemini key. GitHub runs the same checks on every pull request.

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
| "AI analysis failed: Service unavailable" | Set `GEMINI_API_KEY` and restart the backend |
| Feed says "Reconnecting..." | Check that the backend is running, and that `VITE_BACKEND_URL` matches its port |

## Before you put it online

- Sign-up is open: anyone who finds the address can create an account and see every shipment.
- Serve both parts over HTTPS, and set `FRONTEND_ORIGIN`, `VITE_BACKEND_URL` and `TRUST_PROXY`.
- Run one backend instance. Live feed tickets, rate limits and event order are kept in its memory.
