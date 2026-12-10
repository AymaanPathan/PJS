/**
 * The list of production bins a factory has (8 Dec 2026, user: "production bin selection should be a reusable dropdown ...
 * add one option to create as new ... if same tries to add, user can't"). The Production Incharge picks a pallet's
 * production bin from it, and adds a bin the list doesn't have yet. Same rules on both sides: the form says it before
 * saving, the server refuses it.
 *
 * Two spellings of one bin count as the same: the client's own sheets write ANA-3B and ANA-03B, ANA-2A and ANA-02A for one
 * bin, so a number's leading zeros don't make a new bin.
 */

/** A bin as it is saved and shown: trimmed, in capitals, inner spaces gone ("ana 10" → "ANA10", " ana-10 " → "ANA-10"). */
export const factoryBinCode = (v: string | null | undefined): string => (v ?? "").trim().toUpperCase().replace(/\s+/g, "");

/** What makes two codes one bin: the code with each number's leading zeros dropped (ANA-03B and ANA-3B → ANA-3B). */
export const factoryBinKey = (v: string | null | undefined): string => factoryBinCode(v).replace(/\d+/g, (d) => String(Number(d)));

/** The longest code the list keeps: the client's longest is 13 characters (ANA-03B/10/16). */
export const FACTORY_BIN_MAX = 20;

/** Why this code can't be added to the list, or null. `existing` is the factory's list as it stands. */
export function factoryBinProblem(v: string | null | undefined, existing: readonly string[]): string | null {
  const code = factoryBinCode(v);
  if (!code) return "Enter the production bin's name, e.g. ANA-10.";
  if (code.length > FACTORY_BIN_MAX) return `A production bin's name is at most ${FACTORY_BIN_MAX} characters.`;
  if (!/^[A-Z0-9][A-Z0-9\-/]*$/.test(code)) return "Use letters, numbers, - and / only, e.g. ANA-10.";
  const same = existing.find((b) => factoryBinKey(b) === factoryBinKey(code));
  if (same) return same === code ? `${code} is already in the list.` : `${code} is the same bin as ${same}, already in the list.`;
  return null;
}
