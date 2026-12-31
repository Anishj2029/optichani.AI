# API reference

The backend listens on <http://localhost:3001>. All answers are JSON, and names use `snake_case`.

## Routes

| Route | Who can call it | What it does |
| --- | --- | --- |
| `POST /api/auth/register`, `/login` | Anyone | Creates an account or signs in. Returns a token that lasts 30 days |
| `GET /api/auth/profile` | Signed in | Your name, email and role |
| `GET /api/shipments`, `/api/shipments/:id` | Signed in | All shipments with their legs, or one |
| `GET /api/vendors` | Signed in | The score of every vendor. Filters: `days` (180 unless given), `type=road`, `sea` or `air` |
| `GET /api/vendors/:id/legs` | Signed in | The deliveries behind a score, newest first. Takes the same filters, and `outcome=late`, `on_time` or `late_now`, `cause`, `origin`, `destination`, `from`, `to`, `limit`, `skip` |
| `GET /api/events` | Signed in | Events, newest first. Filters: `shipment_id`, `kind=delay`, `limit` (1 to 200, default 50) |
| `GET /api/evidence` | Signed in | Evidence, newest first. Filters: `shipment_id`, `leg_id`, `status`, `ids`, `limit` |
| `GET /api/signals` | Signed in | The signals of one leg. Needs `shipment_id` and `leg_id`. `time` picks a moment other than the last report |
| `GET /api/causes` | Signed in | Every version of the causes found, with the evidence and a suggestion, newest first. Filters: `shipment_id`, `leg_id`, `limit`. The newest also comes with each leg, in short |
| `GET /api/risk` | Signed in | Every version of the risk scores, newest first. Filters: `shipment_id`, `limit`. The newest also comes with each shipment |
| `GET /api/pipeline/log` | Signed in | What the pipeline did, newest first. Filters: `shipment_id`, `limit` |
| `GET /api/pipeline/sources` | Signed in | Whether each source is working or blocked, its last problem, and how many facts it gave or still owes |
| `POST /api/auth/stream-ticket` | Signed in | A ticket for the live feed. It works once, within 30 seconds |
| `GET /events?ticket=...` | Ticket holder | Live feed of events |
| `POST /webhook` | Carriers, with a signature | Saves an event and sends it to open dashboards |
| `POST /reset` | Admin | Restores the sample records and restarts the demo. Other records are left alone |
| `GET /status` | Anyone | Whether the backend is running and the database is connected |

"Signed in" routes need the header `Authorization: Bearer <token>`. A missing or bad login answers 401, a
role that is not allowed 403, and too many requests 429.

## Sending events

`POST /webhook` needs `shipment_id`. A delay also needs `leg_id` and `delay_hours`, and can have `reason`,
`severity`, `message` and `downstream_legs_at_risk`. Send your own `eventId` if you might send an event
twice: a repeat answers `"status": "duplicate"` and changes nothing. An unknown shipment or leg answers 404.

An event without `delay_hours` needs an `eventType`, such as `gps_update` with a `location`. To report that a leg
started or ended, send `leg_id` and `leg_status`, which is `departed` or `arrived`. Add `observedAt` if it
happened earlier.

Each request must be signed with `WEBHOOK_SECRET`:

| Header | Value |
| --- | --- |
| `X-Webhook-Timestamp` | The time now, in seconds since 1970. It must be within 5 minutes of the server's clock |
| `X-Webhook-Signature` | HMAC-SHA256 of `<timestamp>.<request body>`, in hex |

`backend/services/webhookClient.js` is a working example, and `npm run send-delay` and `npm run send-fault` use it.

## A cause

`GET /api/causes?shipment_id=SH-005&leg_id=SH-005-L1&limit=1`, shortened:

```json
[
  {
    "shipment_id": "SH-005",
    "leg_id": "SH-005-L1",
    "version": 4,
    "at": "2026-12-31T11:38:41.000Z",
    "delayed_at": "2026-12-31T11:37:20.000Z",
    "name": "breakdown",
    "probability": 0.96,
    "causes": [{ "name": "breakdown", "label": "Breakdown", "probability": 0.96 }],
    "evidence": [
      {
        "name": "place",
        "value": "stopped",
        "source": "position",
        "statement": "The goods stopped on the way, in the same place for at least 6.1 hours",
        "why": "In the same place for at least 6.1 hours (limit 3)",
        "factor": 4.1,
        "effect": "for",
        "evidence_ids": ["ev-4f0c...", "ev-91ab..."]
      }
    ],
    "unknown": [],
    "explanation": ["Most likely cause: breakdown (96%)."],
    "action": "Ask the carrier for a replacement vehicle or ship, and for the repair report."
  }
]
```

- `name` is `null` when there is not enough evidence. `causes` then still has every probability.
- `factor` says how many times better the evidence fits the likeliest cause than the others. Below 1 it speaks against it.
- `evidence_ids` can be given to `GET /api/evidence?ids=`, separated by commas.

## The live feed

Get a ticket from `POST /api/auth/stream-ticket`, then open `GET /events?ticket=...` as server-sent events. Each message is
JSON with a `type`:

| `type` | Also has | Sent when |
| --- | --- | --- |
| `connected` | | The feed is open |
| `delay` | `event`, `shipment` | A carrier reported a delay |
| The event type, such as `gps_update` | `event`, `shipment` | A carrier sent something else |
| `risk` | `shipment` | There is a new score, status or cause |
| `reset` | | The demo was reset, so load everything again |

The feed closes after an hour. Connect again with a new ticket.
