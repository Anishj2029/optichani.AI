# The demo

About 5 minutes. It shows a delay that the carrier blames on a storm, and how OptiChain finds out that this is not so.

`e2e/demo.spec.js` runs the same steps in a real browser on every pull request. To rehearse it twice in a row by computer:

```bash
cd e2e
npm ci && npx playwright install chromium
npm run rehearse
```

## Before you start

1. Set `RECORDED_ANSWERS=true` in `backend/.env`. The demo then needs no internet, and the weather is always normal.
2. In `backend/`: `npm run seed`, then `npm run dev`. In `frontend/`: `npm run dev`.
3. Open <http://localhost:5173>, sign up, and make yourself an Admin: `npm run set-role -- you@example.com Admin`.
   Refresh the page.
4. Keep a second terminal open in `backend/` for the commands below.

With Docker, start with `RECORDED_ANSWERS=true docker compose up --build`, and put `docker compose exec backend` before
each command.

## The steps

### 1. Delays arrive

Press **Reset Demo**. Four delays arrive in 50 seconds.

> "These are messages from carriers. Each shipment gets a risk score, and OptiChain works out why it is late. For two of
> them it says that there is not enough evidence. It does not guess."

### 2. Why is it late?

On SH-003, press **Why late?** and open a record under the evidence.

> "It says breakdown. Here is the evidence, and here are the stored records behind it. No language model is involved: these
> are fixed probabilities, and the same evidence always gives the same answer."

### 3. A doubtful excuse, and a source that fails

```bash
npm run pipeline -- outage open-meteo on
npm run simulate -- SH-005-L1 stopped
npm run send-delay -- SH-005 SH-005-L1 5 storm
```

Open **Why late?** on SH-005, then **Data Sources**.

> "A truck has been standing still for 6 hours, and the carrier blames a storm. The weather service is down, so OptiChain
> says what it does not know. The service is blocked after 3 failures, and the rest of the app carries on."

### 4. Vendor scores, while the service recovers

```bash
npm run pipeline -- outage open-meteo off
```

Open **Vendor Scorecards** and click FastFreight's number of late legs.

> "Every number is counted from deliveries, and I can open them. Today's delays are in there already."

### 5. The weather is back

After a minute or two, open **Why late?** on SH-005 again and look at **How the answer developed**.

> "The service came back, and the app fetched the weather for the time of the delay by itself. Skies were clear, so the
> storm fell from 37% to 14%. It still does not name a cause: weather services miss about one storm in four. It tells us
> to ask the carrier for proof."

### 6. The truck speaks for itself

Leave the panel open and run:

```bash
npm run send-fault -- SH-005 SH-005-L1 "Gearbox failure"
```

> "The truck reports a gearbox failure. Now it is a breakdown at 96%, against the carrier's word."

### 7. How good is it?

Show [ACCURACY.md](ACCURACY.md).

> "I tested it on 1800 simulated delays and 12 real storms. When it names a cause, it is right 86% of the time. Believing
> the carrier gives 71%. The delays are simulated, so the next step would be real ones."

## If something goes wrong

| What you see | What to do |
| --- | --- |
| No delays after Reset Demo | Look for "Connected · Live" at the bottom right. If it is not there, restart the backend and refresh |
| SH-005 says it already has position reports | Press **Reset Demo**, which clears them, and start again from step 1 |
| The weather does not come back | Wait. The next try is at most 15 minutes away, and **Data Sources** says when. Restarting the backend tries at once |
| Nothing works | Play the backup video |
