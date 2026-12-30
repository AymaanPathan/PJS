import { buildApp } from "./app.js";
import { prepareNextYear } from "./services/years.js";

const app = buildApp();
const port = Number(process.env.PORT ?? 3000);

app
  .listen({ port, host: "0.0.0.0" })
  .then(() => { prepareNextYear().catch((err) => app.log.warn(err, "the next year's tables weren't built ahead")); })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
