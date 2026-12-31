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
cp .env.example .env
```

Open `.env` and set `JWT_SECRET` to your own random value; the file shows a command that makes one.
If you use Atlas, set `MONGO_URI` to its connection string too. Then:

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

### 3. See the demo

Four delays arrive 5, 15, 30 and 50 seconds after the first dashboard connects. They are saved, so they
are still there after you refresh the page or restart the backend. **Reset Demo** clears them, restores
the sample records and plays the delays again. To send your own:

```bash
curl -X POST http://localhost:3001/webhook -H "Content-Type: application/json" \
  -d '{"shipment_id":"SH-005","leg_id":"SH-005-L1","delay_hours":3,"reason":"weather","severity":"medium"}'
```

**AI Analysis** needs a Gemini key from [Google AI Studio](https://aistudio.google.com/apikey). Put it
in `backend/.env` as `GEMINI_API_KEY` and restart the backend.

## Settings

| Variable | File | Required | Purpose |
| --- | --- | --- | --- |
| `MONGO_URI` | `backend/.env` | Yes | Database address |
| `JWT_SECRET` | `backend/.env` | Yes | Signs login tokens |
| `GEMINI_API_KEY` | `backend/.env` | No | Turns on AI analysis |
| `GEMINI_MODEL` | `backend/.env` | No | Gemini model. Defaults to `gemini-3.8-flash` |
| `PORT` | `backend/.env` | No | Backend port. Defaults to 3001 |
| `VITE_BACKEND_URL` | `frontend/.env.local` | No | Backend address. Defaults to `http://localhost:3001` |

Every `VITE_` value ends up in the browser, so never put a secret in one.

## API

| Route | Returns |
| --- | --- |
| `GET /api/shipments` | All shipments with their legs |
| `GET /api/shipments/:id` | One shipment |
| `GET /api/vendors` | All vendors |
| `GET /api/events` | Events, newest first. Filters: `shipment_id`, `kind=delay`, `limit` (1 to 200, default 50) |
| `POST /webhook` | Saves an event and sends it to open dashboards |
| `POST /reset` | Restores the sample records and restarts the demo. Other records are left alone |
| `GET /status` | Whether the backend is running and the database is connected |

`POST /webhook` needs `shipment_id`. A delay also needs `leg_id` and `delay_hours`, and can have `reason`,
`severity`, `message` and `downstream_legs_at_risk`. Send your own `eventId` if you might send an event
twice: a repeat answers `"status": "duplicate"` and changes nothing. An unknown shipment or leg answers 404.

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
| Backend stops with `MONGO_URI is not set` | Create `backend/.env` |
| Dashboard says "No shipments yet" | Run `npm run seed` in `backend/`, then press **Refresh** |
| Dashboard says "Could not load your shipments" | Check that the backend and MongoDB are running. The page recovers by itself |
| "AI analysis failed: Service unavailable" | Set `GEMINI_API_KEY` and restart the backend |
| Feed says "Reconnecting..." | Check that the backend is running, and that `VITE_BACKEND_URL` matches its port |

Do not put the app online yet: every route except the login ones is open to anyone until Phase 2.
