/**
 * The demo server's startup step, in place of seed.ts (docker-compose*.yml, backend-demo): loads the practice data the first
 * time, and leaves it alone on later starts so a deploy doesn't wipe a class's work. The app has no button for starting over: --reset does it.
 *   npx tsx prisma/seedDemo.ts           load it if it isn't there
 *   npx tsx prisma/seedDemo.ts --reset   start over
 */
import { buildApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { assertDemoDatabase } from "../src/demo/mode.js";
import { demoLoadedAt, resetDemo } from "../src/demo/reset.js";

const app = buildApp({ logger: false });
try {
  await assertDemoDatabase(prisma);
  if (process.argv.includes("--reset") || !(await demoLoadedAt())) {
    const started = Date.now();
    await app.ready();
    await resetDemo(app);
    console.log(`Demo data loaded in ${Math.round((Date.now() - started) / 1000)} s.`);
  }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await app.close();
  await prisma.$disconnect();
}
