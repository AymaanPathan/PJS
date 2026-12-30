/**
 * The portal runs year by year (28 Dec 2026, client): each year is a portal of its own, with its own trucks, stock, runs and
 * numbers, and nothing entered in one shows in another. One thing crosses: RCN left in the factory's Bins at the end of a
 * year may be brought into the next one for production (domain/yearCarry.ts).
 *
 * Everything recorded before years existed is 2026's.
 */
export const FIRST_YEAR = 2026;

/** A year as an address writes it: /2027/… Only this century's, so no warehouse's own address is ever taken for one. */
export const YEAR_SEGMENT = /^\/(20\d\d)(?=\/|$|\?)/;

/** The year an address starts with, and the rest of it. `year` is null when it names none. */
export function splitYear(path: string): { year: number | null; rest: string } {
  const m = YEAR_SEGMENT.exec(path);
  return m ? { year: Number(m[1]), rest: path.slice(m[0].length) || "/" } : { year: null, rest: path };
}

/** Years open one after another, so the next year always has the one before it to take setup and stock from. */
export const nextYearToOpen = (open: readonly number[]): number => Math.max(FIRST_YEAR, ...open) + 1;

/**
 * The year the app opens on when the address names none: this calendar year once it is open, else the latest open one before
 * it. A year opened early (2027 in December 2026) isn't landed on until it starts.
 */
export function currentPortalYear(open: readonly number[], calendarYear: number): number {
  return Math.max(FIRST_YEAR, ...open.filter((y) => y <= calendarYear));
}

/** GET /api/years. */
export interface PortalYears {
  /** Oldest first. */
  open: number[];
  current: number;
  /** The one an Admin can open next. */
  next: number;
}
