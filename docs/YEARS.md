# The portal by year

Each year is a portal of its own: its own trucks, stock, production runs, jute balances, approvals, change log and numbers.
Nothing entered in one year shows in another. Everything recorded before years existed is 2026's.

| | Address |
|---|---|
| A year's portal | `/2026/…`, `/2027/…` |
| No year in the address | the current year (this calendar year once it is open, else the latest open one before it) |
| A link saved before years existed, like `/bouake/receipts` | 2026 |

## Using it

- **Change year:** the year button at the top right of every page. It is amber when the year on screen isn't the current one.
- **Open the next year:** an Admin, in the same menu. Years open one after another (2027, then 2028). It takes a few
  seconds (up to a minute if the server is still preparing that year, as just after opening the one before) and can't be undone from the app. A year can be opened early: people keep landing on the current year until January.

A new year starts with the warehouses, Bins, suppliers and origins of the year before, and no records. After that each year keeps
its own lists: a supplier added in 2027 isn't in 2026. User accounts are the exception: one username and password works in every
year, and a change to an account applies to all of them.

Earlier years stay open and can still be corrected.

## Stock carried into the next year

RCN left in a factory (Central) warehouse's Bins can be brought into the next year, for production: **Production runs › Start a
production run › Stock from 2026**.

- An Admin or the Warehouse Incharge brings over all or part of a Bin. The kg leaves the Bin in the old year and is in the same Bin
  in the new one, with the Bin's moisture and KOR, so it is never counted twice.
- It can be put back until production has used it.
- Only the year just before: 2028 takes what 2027 has left, including what 2027 itself brought from 2026.
- Not carried: stock in Unit warehouses, and anything already in production (silos, kernels, packed pouches). Those are finished in
  the year they started in.

## Numbers

IDs carry the portal's year (`REC-BKE-2027-0001`), even for a truck dated 30 December 2026 but entered in 2027. By its date it would
take a number 2026 may already have given out.

## How it is built

One Postgres **schema** per year in the same database: 2026 is the original `public`, 2027 is `y2027`. The code and the migrations
are the same for all of them.

- `backend/src/years/plugin.ts` takes the year off the address and keeps it for the request (`context.ts`). `prisma` in
  `backend/src/db.ts` is then that year's client. Services and routes don't mention years.
- `accountsDb` is always the first year's: sessions live there, and `years/accounts.ts` copies each change to a user to every year.
- `services/years.ts` opens a year: makes the schema, runs every migration in it, copies the setup. A schema counts as open only
  once its comment says so, so a failed attempt can be tried again.
- The migrations are the slow part, so the server builds the next year's empty tables ahead, in the background, when it starts and
  after a year is opened. An empty `y2028` in the database is therefore normal: it isn't open until an Admin opens it.
- `services/production/carryForward.ts` saves one `YearCarry` row in the new year. The old year's Bin stock reads it from there.
- The rules both sides share are in `packages/contract/src/domain/portalYear.ts` and `yearCarry.ts`.
- `backend/tests/years.test.ts` opens years on a database of its own and proves they share nothing but accounts and carried stock.

**Writing a migration:** never name a schema (`public."Bin"`); it runs once per year. **Raw SQL in a service:** the same, and through
`prisma`. **A link in the frontend:** a router link, or `yearUrl()` for another year, never a bare `href="/…"`.

## On the server

- `prisma migrate deploy` updates 2026; the seed step that follows it at every start updates the other open years.
- A backup must take the whole database. `pg_dump` does by default; don't limit it with `-n public`.
- Demo mode has one year only.
