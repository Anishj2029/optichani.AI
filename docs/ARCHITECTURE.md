# Architecture

One backend, one dashboard and one database. The reasons behind the design are in the
[roadmap](../ROADMAP.md#the-pipeline).

```mermaid
flowchart LR
  CARRIER["Carriers and vehicles"] -->|signed events| HOOK
  subgraph Backend
    HOOK["Webhook"] --> EV["Event service"]
    PIPE["Analysis pipeline"]
    API["API"]
    FEED["Live feed"]
  end
  subgraph MongoDB
    SHIP[("Shipments, events,<br/>vendors, past legs")]
    FACTS[("Evidence, causes,<br/>scores, log")]
  end
  EV --> SHIP
  EV --> FEED
  SHIP --> PIPE
  PIPE <--> FACTS
  PIPE --> SHIP
  PIPE --> FEED
  OUT["Open-Meteo, OSRM,<br/>Nager.Date"] <--> PIPE
  SHIP --> API
  FACTS --> API
  API --> UI["Dashboard"]
  FEED -->|server-sent events| UI
```

## What happens to a delay

```mermaid
sequenceDiagram
  participant C as Carrier
  participant B as Backend
  participant P as Pipeline
  participant W as Weather service
  participant D as Dashboard
  C->>B: Delay of 5 hours, "storm" (signed)
  B->>B: Save the event, update the shipment
  B->>D: Show the delay
  B->>P: Wake up
  P->>W: What was the weather there, at that time?
  W--xP: No answer
  P->>D: Not enough evidence. Unknown: the weather
  Note over P,W: Blocked after 3 failures. One test call after 1, 2, 4... minutes
  P->>W: What was the weather there, at that time?
  W->>P: Normal
  P->>D: A storm is unlikely. Likeliest: a breakdown
```

## Where things are

| Folder | What it does |
| --- | --- |
| `backend/server.js` | Routes, the live feed and the scripted demo |
| `backend/services/` | Recording events, vendor scores, sample data, signatures |
| `backend/pipeline/` | From events to evidence, signals, risk and causes. One folder for each layer |
| `backend/accuracy/` | Measures how often the causes are right. See [ACCURACY.md](ACCURACY.md) |
| `backend/models/`, `pipeline/*/` | What is stored in MongoDB |
| `backend/scripts/` | Commands to set up, simulate and look inside |
| `frontend/src/context/` | The login, and the live data that the screens share |
| `frontend/src/components/` | The screens and panels |
| `e2e/` | The demo in a real browser |

## What is stored

| Collection | One record is | Changed later? |
| --- | --- | --- |
| `shipments` | A shipment with its legs, and in short its newest score and causes | Yes |
| `shipmentevents` | A message from a carrier | No. Only marked as used |
| `evidence` | One fact, or a note that it is missing | Only when a missing fact arrives |
| `rootcauses`, `assessments` | One version of an answer, with the evidence it used | Never |
| `pipelinelogs` | Something that the pipeline did | Never |
| `vendors`, `pastlegs` | A carrier, and a delivery from before | No |
| `users` | An account, with a hashed password | Yes |
| `sourceswitches` | A test outage | Yes |

**Reset Demo** and `npm run seed` replace the sample shipments and delete everything that was learned about them.

## Rules that keep it reliable

- An event is saved before anyone hears about it, and a repeated one changes nothing.
- The pipeline reads its work from the database, so nothing is lost when the server stops.
- A layer of the pipeline cannot reach into another. A test reads the imports.
- The engines touch no database and no network. The same input always gives the same answer.
- What a carrier reported is never overwritten by what the engine found.
- Run one backend only. Feed tickets, rate limits, event order and blocked sources are kept in its memory.
