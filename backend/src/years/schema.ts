/**
 * Where each year's records are: a Postgres schema of its own in the one database, holding the same tables. The first year
 * stays in the schema DATABASE_URL names (public), where everything already was; 2027 is "y2027", and so on.
 */
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";

const PER_YEAR_CONNECTIONS = "10";

const databaseUrl = () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL isn't set.");
  return new URL(url);
};

export const schemaOf = (year: number): string =>
  year === FIRST_YEAR ? databaseUrl().searchParams.get("schema") ?? "public" : `y${year}`;

export function urlOf(year: number): string {
  const url = databaseUrl();
  if (year === FIRST_YEAR) return url.href;
  url.searchParams.set("schema", schemaOf(year));
  // Each open year keeps connections of its own: capped, so several years can't use up what Postgres allows.
  if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", PER_YEAR_CONNECTIONS);
  return url.href;
}

/** `"y2027"."Bin"`, for the few statements that reach into another year's tables. Both parts are the app's own words, never typed. */
export const tableIn = (year: number, table: string): string => `"${schemaOf(year)}"."${table}"`;
