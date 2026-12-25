/**
 * The practice production data (src/demo/production.ts) in an ordinary dev database, for trying Production out without
 * demo mode — opt-in, and removable in one command:
 *
 * Inside the dev stack's backend container, which already has DATABASE_URL:
 *   docker compose exec backend sh -c "cd /app/backend && npm run demo:production"          add it
 *   docker compose exec backend sh -c "cd /app/backend && npm run demo:production:remove"   take every bit of it out
 * Or on the host, once backend/.env exists (copy backend/.env.example; the db is published on localhost:5432):
 *   npm run demo:production -w backend   /   npm run demo:production:remove -w backend
 *
 * Everything lives in its own Central warehouse, DEMO FACTORY (code DMO); YAKRO FACTORY and the real records are never
 * touched. An admin picks "DEMO FACTORY" in the factory dropdown on Production to see it.
 */
import { prisma } from "../src/db.js";
import { DEMO_FACTORY } from "../src/demo/people.js";
import { addDemoProduction } from "../src/demo/production.js";

const SITE = DEMO_FACTORY.name;
/** Where its bins were before 25 Dec 2026: still taken out of a database that has it. */
const OLD_STORE = "DEMO-STORE-1";

async function remove() {
  const atLot = { lot: { batch: { warehouse: SITE } } };
  const atLoad = { rcnReceipt: { batch: { warehouse: SITE } } };
  await prisma.lotEntry.deleteMany({ where: atLot });
  await prisma.shellingDay.deleteMany({ where: atLot });
  await prisma.lotCookRun.deleteMany({ where: atLot });
  await prisma.packedOut.deleteMany({ where: { packed: { batch: { warehouse: SITE } } } });
  await prisma.packedLine.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.factoryLot.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.truckMovement.deleteMany({ where: { warehouse: SITE } });
  await prisma.boilerReading.deleteMany({ where: { warehouse: SITE } });
  await prisma.manualCalibration.deleteMany({ where: { sizingCheck: { batch: { warehouse: SITE } } } });
  await prisma.sizingCheck.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.rcnPallet.deleteMany({ where: atLoad });
  await prisma.rcnEmptyPalletStack.deleteMany({ where: atLoad });
  await prisma.rcnMoistureCheck.deleteMany({ where: atLoad });
  await prisma.rcnReceipt.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.machinePeelingDay.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.peelingDay.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.factoryBin.deleteMany({ where: { warehouse: SITE } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: SITE } });
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [SITE, OLD_STORE] } } });
  await prisma.bin.deleteMany({ where: { code: { startsWith: "DEMO-BIN-" } } });
  await prisma.warehouse.deleteMany({ where: { name: OLD_STORE } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}

async function add() {
  if (await prisma.warehouse.findUnique({ where: { name: SITE } })) {
    throw new Error(`${SITE} already exists. Run the remove command first (see the top of prisma/demoProduction.ts) to start it again.`);
  }
  await prisma.warehouse.create({ data: { ...DEMO_FACTORY, source: "demo data" } });
  const created = await addDemoProduction(SITE);
  console.log(`Demo production data added at ${SITE}: ${created} records, 3 production runs. On Production, pick "${SITE}" in the factory dropdown.`);
}

const removing = process.argv.includes("--remove");
(removing ? remove().then(() => console.log(`Demo production data removed (${SITE}).`)) : add())
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    // A half-added demo is taken out again, so the next try starts clean.
    if (!removing) await remove().catch(() => {});
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
