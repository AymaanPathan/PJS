/**
 * Whether an uploaded file is for the year's portal it is being uploaded into (30 Dec 2026, user): each year keeps its own
 * records (docs/YEARS.md), and the floor's files run on from year to year, so last year's file would go into this year
 * unseen. Said before anything is saved, and never refused: a truck of 30 December may belong in the new year's portal.
 */
import { parseDateInput } from "@anagroci/contract/domain/dateFormat";
import { FIRST_YEAR } from "@anagroci/contract/domain/portalYear";
import { DEMO_MODE } from "../../demo/mode.js";
import { currentYear } from "../../years/context.js";
import { cellToPlain } from "./cells.js";
import { sheetByTitle } from "./sheets.js";
import type { ParsedWorkbook } from "./types.js";

/** The year of a cell that is a date. A time alone is a date of 1899 in Excel, hence the bounds. */
function yearOfCell(cell: unknown): number | null {
  const v = cellToPlain(cell);
  const y = v instanceof Date ? v.getUTCFullYear() : typeof v === "string" ? Number((parseDateInput(v.slice(0, 10)) ?? "").slice(0, 4)) : 0;
  return y >= 2000 && y < 2100 ? y : null;
}

/** How many rows are dated in each year, by the first date on the row. Rows with none, and lists (suppliers, Bins), don't count. */
export function rowsByYear(parsed: ParsedWorkbook): Map<number, number> {
  const rows = new Map<number, number>();
  for (const sheet of parsed.sheets.values()) {
    if (sheetByTitle(sheet.name)?.master) continue;
    for (const { cells } of sheet.rows) {
      for (const h of sheet.headers) {
        const y = yearOfCell(cells[h]);
        if (y === null) continue;
        rows.set(y, (rows.get(y) ?? 0) + 1);
        break;
      }
    }
  }
  return rows;
}

/** What to say when rows are of another year than `year`; null when none are. Anything older than the first year is the first year's. */
export function otherYearWarning(year: number, rows: ReadonlyMap<number, number>): string | null {
  const other = [...rows].filter(([y]) => y !== year && !(year === FIRST_YEAR && y < year)).sort(([a], [b]) => a - b);
  if (!other.length) return null;
  const said = other.map(([y, n]) => `${n.toLocaleString("en-US")} ${n === 1 ? "row" : "rows"} dated ${y}`);
  const list = said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`;
  return `You are in ${year}, but this file has ${list}.\nIf you go on, they are saved in ${year}.\nWrong year? Close this window, change the year at the top right, and upload the file there.`;
}

/** For a preview, in the portal it is being made in. Demo mode has one year, whatever dates people practise with. */
export const yearWarningOf = (parsed: ParsedWorkbook): string | null => (DEMO_MODE ? null : otherYearWarning(currentYear(), rowsByYear(parsed)));
