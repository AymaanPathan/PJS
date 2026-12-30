/** Builds one year's tables, or brings them up to date: the same migrations as the first year's, run on that year's schema. */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { urlOf } from "./schema.js";

const BACKEND = fileURLToPath(new URL("../../", import.meta.url));

export async function migrateYear(year: number): Promise<void> {
  await promisify(execFile)(process.execPath, [createRequire(import.meta.url).resolve("prisma/build/index.js"), "migrate", "deploy"], {
    cwd: BACKEND, env: { ...process.env, DATABASE_URL: urlOf(year) },
  });
}
