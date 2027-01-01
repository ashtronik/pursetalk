# PurseTalk

**Talk it over before you spend it.** PurseTalk is a personal money agent that lives on a Fly.io Sprite. Tell it what you earn, spend and owe, by voice or typing. It works out what is safe to spend today, and when you want something bigger, it asks you to sleep on it.

**Try it, no sign-up:** https://pursetalk.vercel.app (opens the app on its Sprite, https://money-guardian-caoyr.sprites.app)

Built for Fly.io's Hack-mas 2026.

## The main moment

1. You say: "I want 80 for new headphones."
2. PurseTalk checks your plan. With $30.00 left today, 80 doesn't fit: each day until payday would drop from $30.00 to $25.29.
3. You choose: wait, take the part that fits, say it's urgent, or never mind.
4. When the wait ends, you take it or keep the money. What you keep is counted, and next time it reminds you what you said.

The wait is 3 hours unless you change it, and 20 seconds in the demo.

## What it does

- Writes down spending, income and cash from one spoken or typed note
- Keeps bills, savings and trip budgets aside first, then gives you a daily amount
- Answers "Can I afford this?" without changing anything
- Reads transfer receipts from a picture
- Checks your subscriptions: yearly cost, price rises, keep or pause
- Makes a monthly report, locked with your own key

It plans, records and advises. Your money never moves.

## Who does what

| Service | Its job here | Code |
|---|---|---|
| Fly.io Sprite | Runs the whole app, keeps its data, sleeps when idle and wakes on a visit | [`server/main.ts`](server/main.ts) |
| Deepgram | Hears you and speaks back | [`deepgram.ts`](server/connectors/deepgram.ts) |
| Pinecone | Finds similar things you wanted before, by meaning | [`pinecone.ts`](server/connectors/pinecone.ts) |
| Box | Stores receipts and monthly reports, already locked | [`box.ts`](server/connectors/box.ts) |
| WorkOS | Sign-in and private accounts | [`workos.ts`](server/connectors/workos.ts) |
| Gemini, OpenRouter | Turn a note into entries and read receipts | [`chain.ts`](server/ai/chain.ts) |

The services are called through Sprites connectors, so their keys never enter the Sprite or this repo. The WorkOS sign-in step itself needs no secret (PKCE).

## Code decides, the AI only listens

- The AI turns words into data. Every amount must be found in what you said, or the app asks: [`note.ts`](server/ai/note.ts)
- Plain code makes every decision about money, in whole cents: [`plan.ts`](server/engine/plan.ts), [`request.ts`](server/engine/request.ts)
- Every sentence it says is built from your own records: [`say.ts`](server/ai/say.ts)
- Receipts and reports are encrypted before they go to Box (AES-256-GCM). Deleting your data destroys the key: [`lock.ts`](server/connectors/lock.ts)
- When the AI is busy, a typed form takes over.

## Run it

Needs Node 24 or newer.

```bash
npm ci
npm run build
npm start
```

Open http://localhost:8080. Without any addresses set, the typed form and the plan still work. [`.env.example`](.env.example) lists the connectors.

To see everything with stand-ins for the outside services: `npm run build`, then `npm run preview`, and open http://localhost:4173.

## Check it

```bash
bash scripts/check.sh   # lint, types, tests, build, a real start and stop
npm run break           # switches off each money and safety rule and makes sure a test notices
```
