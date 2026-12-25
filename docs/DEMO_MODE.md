# Demo mode: teaching the app on demo data

Demo mode is the whole app at a second address, with its own database full of invented records. People can type, approve,
reject and break anything in it. The real records can't be reached from it.

| | Real app | Demo mode |
|---|---|---|
| Address (live) | https://pjs.agilemorph.in | https://pjs.agilemorph.in/demo |
| Address (dev) | http://localhost:8080 | http://localhost:8080/demo |
| Warehouses | the client's own | DEMO UNIT and DEMO FACTORY |
| Sign-in | each person's own account | shared demo users, one password for the class |

Every demo page has an amber "Demo mode" flag at the top, and the browser tab's name starts with "DEMO".

## Running a class

1. Open the demo: the "Demo mode" button on the sign-in page, or "Demo mode" at the bottom of the menu.
2. Type a username from the list below and the demo password. The sign-in page is flagged "Demo mode".
3. To carry on as someone else, click the user's name at the top right and pick another under **Switch user**. No password is asked again.

There is no reset in the app, so nobody can clear a class's work by mistake. Whoever looks after the server starts the demo over,
before a new class, with the command under "Starting over" below.

Everyone shares the same demo data: two people working on the same truck see each other's changes, as in the real app.
If a class is large, give each group its own truck.

## The demo users

| Person | Username | Works at |
|---|---|---|
| Administrator | `admin` | every warehouse |
| Warehouse Incharge | `incharge.demo-unit`, `incharge.demo-factory` | their warehouse |
| Branch Manager | `manager.demo-unit`, `manager.demo-factory` | their warehouse |
| QFS Officer | `qfs.demo-unit`, `qfs.demo-factory` | their warehouse |
| Price Approval | `price.demo-unit`, `price.demo-factory` | their warehouse |
| Production Incharge | `production.demo-factory` | DEMO FACTORY |
| Factory Manager | `factory.demo-factory` | DEMO FACTORY |

## What is waiting for each person

| Person | Ready to work on |
|---|---|
| Warehouse Incharge, DEMO UNIT | Trucks at every step from arrival to GRN; a quality check and a reception correction in Approvals; one sun drying out and one back; a transfer lot ready to load |
| QFS Officer, DEMO UNIT | Weighed trucks to sample, a truck needing its final quality, a drying round and a transfer lot to check |
| Price Approval, DEMO UNIT | Trucks with a GRN and no price |
| Branch Manager, DEMO UNIT | Delivery plans, one partly received; a supplier request waiting |
| Warehouse Incharge, DEMO FACTORY | A truck from DEMO UNIT being received and another on the road; supplier trucks; bins with stock to start a production run |
| Production Incharge | DEMO-RUN-B and DEMO-RUN-C at intake; DEMO-RUN-A with Lots to cook, shell and dry, and pouches to dispatch |
| Factory Manager | The same runs, to read |

A full exercise that passes one truck through everyone's hands is in [DEMO_SCRIPT.md](DEMO_SCRIPT.md). Its steps are the same in the
demo with the people above.

## What differs from the real app

- A fiche photo is kept but not read automatically, so its fields are typed. Reading costs money for every photo. To turn it on, set
  `DEMO_ANTHROPIC_API_KEY`.

## Setting it up on the server

Set `DEMO_MODE_PASSWORD` in `.env.prod`, then deploy as usual (`DEPLOY.md`). Use a password that is used nowhere else: a whole class will know it.
Without one the demo stays down and the real app runs as normal.

A deploy keeps what has been done in the demo.

### Starting over

This removes everything done in the demo, for everyone, signs everyone out and loads the starting data again. It can take a minute, so
run it when no class is on. The dates in the data count back from that day.

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec backend-demo npx tsx prisma/seedDemo.ts --reset
```

On a dev machine: `docker compose exec backend-demo npx tsx prisma/seedDemo.ts --reset`.

## How the two are kept apart

- **Its own server and database.** `backend-demo` and `db-demo` in the compose files. `backend-demo` is given only the demo
  database's address, and in production it is on a network with no route to the real one.
- **The reset checks where it is.** It runs only with `DEMO_MODE=true` and on a database whose name ends in `_demo`
  (`backend/src/demo/mode.ts`). The real server doesn't have the route at all.
- **Its own sign-in.** The demo's cookie has another name and is sent only under `/demo`, so one browser can be signed in to both.
- **The address decides the mode** (`frontend/src/config/appMode.ts`), for as long as the page is open.
- **Leaving is said.** Someone signed in to both who changes the address from `/demo` to the real app is told "You have left demo
  mode" before carrying on (`frontend/src/components/demo/LeftDemoNotice.tsx`). A new tab doesn't say it: it was never in the demo.

The demo data is in `backend/src/demo/`. It is entered through the app's own routes and workbook upload, so
`backend/tests/demoData.test.ts` fails when a new rule or field no longer accepts it.
