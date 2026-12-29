# PurseTalk

Talk about your money, and it looks after the plan. You say what you earned, spent and owe. PurseTalk works out what is safe to spend each day, and when you want something bigger, it asks you to sleep on it.

Work in progress for Fly.io's Hack-mas.

## Run it

Needs Node 24 or newer.

```bash
npm ci
npm run build
npm start
```

Open http://localhost:8080.

## Check it

```bash
bash scripts/check.sh   # lint, types, tests, build, a real start and stop
npm run break           # switches off each money and safety rule and makes sure a test notices
```
