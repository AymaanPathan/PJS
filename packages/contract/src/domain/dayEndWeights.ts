/**
 * Production runs by production bin (production meeting, 18 Nov 2026: "Track production inventory by production bin rather
 * than daily BTM number", "Track Empty Pallet Weights ... selectable by date and production bin"; built 1 Dec 2026).
 *
 *   Warehouse bin ──(net = gross − bags − empty pallets)──► production bin ──(taken out for calibration)──► size silos
 *                                                            − dust − voids (cleaning, at day end)
 *
 * On the floor the empty pallets are not weighed per load: they are gathered through the day and weighed together, 10–15 at
 * a time, and the dust and voids come out in cleaning at day end. So each day's empty pallets, dust and voids are recorded once
 * per production bin (a day-end record). Every load whose pallets went into that bin that day takes its share of the empty
 * pallets by its share of the gross weight. Once a load's every production bin has its day-end record for the load's date, the
 * load's net is out of its warehouse bin and in the production bin(s); until then nothing moves, since the net isn't known
 * while the pallets' own wood is still in the scale's figure. Dust and voids leave the production bin, never the warehouse's
 * (the warehouse did send them). A take-out moves kg from a production bin into the run's size silos.
 *
 * The floor sends RCN from a production bin to the silos all through the day, before that day's net is known (user, 8 Dec
 * 2026). So a take-out may send gross: what the bin holds as net first, the rest out of gross still waiting for its day-end
 * weights. Until those are saved it is in the silos as gross, net pending. Once they are, that day's bags, empty pallets,
 * dust and voids come off what was sent and what is left in the bin alike, by their share of the day's gross (takeOutShares):
 * the silos end up holding net, as the client confirmed, and the bin never goes below zero for it.
 *
 * A load that has its own final weight — saved per load before 1 Dec 2026, or from the client's tally sheet, which records the
 * empty pallets, dust and voids on the load's (BTM's) rows — keeps it and goes straight into the silos, as it did: it is real,
 * and it is not shared out again or put through a production bin after the fact.
 */
import { numberProblem } from "./fieldRules.js";
import { palletBagsKg, weighingTotals, type WeighingTotals } from "./rcnWeighing.js";
import { rcnFutureLimit } from "./rcnReceipt.js";
import { todayIso } from "./dateFormat.js";

export interface DayEndKey {
  /** The load's date (ISO), the day the pallets were weighed. */
  date: string;
  /** The production bin the pallets went into, in capitals (ANA-10). */
  factoryBin: string;
}

export const dayEndKey = (date: string, factoryBin: string): string => `${date}|${factoryBin.trim().toUpperCase()}`;

/** One day-end record as the rules need it: the empty pallets' weighings, dust and voids. Blank dust or voids is not recorded. */
export interface DayEndFacts extends DayEndKey {
  emptyPallets: { weightKg: string }[];
  dustKg?: string | null;
  voidsKg?: string | null;
  /** The jute bags' weight typed at day end (29 Dec 2026); blank on a day-end saved before: what the pallets' own add up to. */
  bagsKg?: string | null;
}

interface PalletFacts { grossKg: string; bags: string; bagsKg?: string | null; factoryBin: string }

/** A load as the rules need it. `finalWeight` is its own, when it has one (see above); then it takes no day-end share. */
export interface LoadFacts {
  id: string;
  date: string;
  pallets: PalletFacts[];
  finalWeight: { emptyPallets: { weightKg: string }[]; dustKg?: string; voidsKg?: string } | null;
}

/**
 * A load's kg, wherever its closing figures come from. A day-end load's dust and voids are 0: they leave the production bin,
 * not the load, and its toSilosKg is 0, since it goes into a production bin, not the silos.
 */
export interface LoadWeighing extends WeighingTotals {
  /** Its net is known and out of its warehouse bin: in the silos (its own final weight) or in its production bin(s). */
  closed: boolean;
  /** "load": its own final weight, straight into the silos; "day_end": its share of the day-end weights, into its production
   * bin(s); "none": no pallet weighed yet. */
  source: "load" | "day_end" | "none";
  /** The day-end weights it is still waiting for, one per production bin its pallets went into. */
  waitingFor: DayEndKey[];
}

/** The pallets of one day into one production bin, from every load that shares its day-end weights. */
export interface DayEndGroup<R extends DayEndFacts = DayEndFacts> extends DayEndKey {
  loadIds: string[];
  pallets: PalletFacts[];
  /** Its day-end weights; null until production saves them. */
  record: R | null;
  /** The group's own sum: its gross, bags, and (once saved) empty pallets, dust, voids, net and what goes into the silos. */
  totals: WeighingTotals;
}

const kg2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: string | null | undefined) => {
  const n = Number((v ?? "").trim());
  return (v ?? "").trim() !== "" && Number.isFinite(n) ? n : 0;
};

/**
 * `total` shared out by `weights` (each load's gross), to the hundredth, the last part taking what rounding left so the parts
 * always add up to the total exactly: one figure, never a few grams lost between the day and its loads.
 */
export function shareOut(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === weights.length - 1 ? kg2(total) : 0));
  const parts = weights.map((w) => kg2((total * w) / sum));
  parts[parts.length - 1] = kg2(total - parts.slice(0, -1).reduce((a, b) => a + b, 0));
  return parts;
}

/** Every day × production bin the pallets of these loads make, with their day-end weights where saved; newest day first. */
export function dayEndGroups<R extends DayEndFacts>(loads: LoadFacts[], records: R[]): DayEndGroup<R>[] {
  const byKey = new Map(records.map((r) => [dayEndKey(r.date, r.factoryBin), r]));
  const groups = new Map<string, DayEndGroup<R>>();
  for (const load of [...loads].sort((a, b) => a.id.localeCompare(b.id))) {
    if (load.finalWeight) continue;
    for (const p of load.pallets) {
      const key = dayEndKey(load.date, p.factoryBin);
      let g = groups.get(key);
      if (!g) {
        g = { date: load.date, factoryBin: p.factoryBin.trim().toUpperCase(), loadIds: [], pallets: [], record: byKey.get(key) ?? null, totals: weighingTotals([]) };
        groups.set(key, g);
      }
      if (!g.loadIds.includes(load.id)) g.loadIds.push(load.id);
      g.pallets.push(p);
    }
  }
  for (const g of groups.values()) {
    g.totals = weighingTotals(g.pallets, g.record ? { emptyPallets: g.record.emptyPallets, dustKg: g.record.dustKg ?? undefined, voidsKg: g.record.voidsKg ?? undefined, bagsKg: g.record.bagsKg ?? undefined } : undefined);
  }
  return [...groups.values()].sort((a, b) => (a.date === b.date ? a.factoryBin.localeCompare(b.factoryBin) : b.date.localeCompare(a.date)));
}

/**
 * Each load's kg. `loads` must hold every load that shares a day-end with any of them (a run's loads on those days), since a
 * day's empty pallets, dust and voids are shared out between all of that day's loads into the bin.
 */
export function loadWeighings(loads: LoadFacts[], records: DayEndFacts[]): Map<string, LoadWeighing> {
  const out = new Map<string, LoadWeighing>();
  // Each load's share of the empty pallets of each saved day-end.
  const shares = new Map<string, number>();
  // And of a bags' weight typed at day end: what it moves the load's bags by, from its own pallets' figure.
  const bagsMoved = new Map<string, number>();
  const byId = new Map(loads.map((l) => [l.id, l]));
  for (const g of dayEndGroups(loads, records)) {
    if (!g.record) continue;
    const palletsIn = g.loadIds.map((id) => byId.get(id)!.pallets.filter((p) => dayEndKey(g.date, p.factoryBin) === dayEndKey(g.date, g.factoryBin)));
    const gross = palletsIn.map((ps) => ps.reduce((n, p) => n + num(p.grossKg), 0));
    const pallet = shareOut(g.totals.palletKg, gross);
    g.loadIds.forEach((id, i) => shares.set(id, (shares.get(id) ?? 0) + pallet[i]!));
    if (num(g.record.bagsKg)) {
      // Shared by each load's bags (by their weight where the pallets have one), so the loads still add up to the day's figure.
      const own = palletsIn.map((ps) => ps.reduce((n, p) => n + palletBagsKg(p), 0));
      const bags = shareOut(g.totals.bagsKg, own);
      g.loadIds.forEach((id, i) => bagsMoved.set(id, (bagsMoved.get(id) ?? 0) + bags[i]! - own[i]!));
    }
  }

  const saved = new Set(records.map((r) => dayEndKey(r.date, r.factoryBin)));
  for (const load of loads) {
    if (load.finalWeight) {
      out.set(load.id, { ...weighingTotals(load.pallets, load.finalWeight), closed: true, source: "load", waitingFor: [] });
      continue;
    }
    const base = weighingTotals(load.pallets);
    const keys = [...new Set(load.pallets.map((p) => dayEndKey(load.date, p.factoryBin)))];
    const waitingFor = keys.filter((k) => !saved.has(k)).map((k) => ({ date: load.date, factoryBin: k.split("|")[1]! }));
    const palletKg = kg2(shares.get(load.id) ?? 0);
    const bagsKg = kg2(base.bagsKg + (bagsMoved.get(load.id) ?? 0));
    const netKg = kg2(base.grossKg - bagsKg - palletKg);
    out.set(load.id, {
      ...base, bagsKg, palletKg, netKg, dustKg: 0, voidsKg: 0, toSilosKg: 0,
      closed: load.pallets.length > 0 && waitingFor.length === 0,
      source: load.pallets.length ? "day_end" : "none",
      waitingFor,
    });
  }
  return out;
}

/** A pallet's bags' weight, re-exported for the day-end table, which shows it per group. */
export { palletBagsKg };

/**
 * What a take-out's kg are: "net", out of what the bin holds as net; "gross", out of gross still waiting for its day-end
 * weights. Fixed when it is saved (splitTakeOut), as it says what the floor's figure was. Blank on older rows: net.
 */
export type TakeOutBasis = "net" | "gross";

/** One kg taken out of a production bin for calibration, as the rules need it. */
export interface TakeOutFacts { id?: number; date: string; factoryBin: string; kg: string; basis?: string | null }

/** What one take-out put into the silos. */
export interface TakeOutShare {
  /** Net, known: a net take-out's own kg, and a gross one's part whose day-end weights are saved, at that day's net. */
  netKg: number;
  /** Gross still waiting for its day-end weights: in the silos, its net not known yet. */
  pendingGrossKg: number;
}

/**
 * What each take-out put into the silos, in the order given. Each production bin's days are drawn on oldest first, a day only
 * by take-outs on or after it: a net take-out out of the days whose net is known, a gross one out of any day's gross. A gross
 * part of a saved day counts at that day's net per kg of gross (net − dust − voids over gross), so the day's bags, pallets,
 * dust and voids come off what was sent and what stays in the bin by the same share. More than the bin had is counted as it
 * was typed, net: a figure to check, never hidden.
 */
export function takeOutShares(groups: DayEndGroup[], takeOuts: TakeOutFacts[]): TakeOutShare[] {
  const days = new Map<string, { date: string; grossKg: number; netKg: number | null; left: number }[]>();
  for (const g of [...groups].sort((a, b) => a.date.localeCompare(b.date))) {
    const list = days.get(g.factoryBin) ?? [];
    list.push({ date: g.date, grossKg: g.totals.grossKg, netKg: g.record ? g.totals.netKg - g.totals.dustKg - g.totals.voidsKg : null, left: 1 });
    days.set(g.factoryBin, list);
  }
  const order = takeOuts.map((t, i) => ({ t, i })).sort((a, b) => a.t.date.localeCompare(b.t.date) || (a.t.id ?? a.i) - (b.t.id ?? b.i));
  const out: TakeOutShare[] = takeOuts.map(() => ({ netKg: 0, pendingGrossKg: 0 }));
  for (const { t, i } of order) {
    const kg = num(t.kg);
    const open = (days.get(t.factoryBin.trim().toUpperCase()) ?? []).filter((d) => d.date <= t.date && d.left > 1e-9);
    let need = kg;
    if (t.basis === "gross") {
      let netKg = 0;
      let pendingGrossKg = 0;
      for (const d of open) {
        if (need <= 1e-9) break;
        if (d.grossKg <= 0) continue;
        const take = Math.min(need, d.left * d.grossKg);
        d.left -= take / d.grossKg;
        need -= take;
        if (d.netKg === null) pendingGrossKg += take;
        else netKg += (take * d.netKg) / d.grossKg;
      }
      out[i] = { netKg: kg2(netKg + Math.max(need, 0)), pendingGrossKg: kg2(pendingGrossKg) };
    } else {
      for (const d of open) {
        if (need <= 1e-9) break;
        if (d.netKg === null || d.netKg <= 0) continue;
        const take = Math.min(need, d.left * d.netKg);
        d.left -= take / d.netKg;
        need -= take;
      }
      out[i] = { netKg: kg2(kg), pendingGrossKg: 0 };
    }
  }
  return out;
}

/**
 * One bin's line of a send, as it is saved: out of the bin's net first, the rest as gross out of what waits for its day-end
 * weights. Two parts when it takes both; kg above both is left to the limit check (takeOutError).
 */
export function splitTakeOut(kg: number, netKg: number, pendingGrossKg: number): { basis: TakeOutBasis; kg: number }[] {
  const fromNet = kg2(Math.min(kg, Math.max(netKg, 0)));
  const fromGross = kg2(kg - fromNet);
  if (fromGross <= 0.005 || pendingGrossKg <= 0.005) return [{ basis: "net", kg: kg2(kg) }];
  return [...(fromNet > 0.005 ? [{ basis: "net" as const, kg: fromNet }] : []), { basis: "gross", kg: fromGross }];
}

/** One line of a production bin's history: in from a day's loads, out as that day's dust and voids, out to calibration. */
export interface ProductionBinMovement {
  date: string;
  kind: "in" | "dust_voids" | "out";
  /** Signed: + in, − out. */
  kg: number;
  /** The loads (in), or the take-out's number (out). */
  ref: string;
}

/** A production bin's stock, worked out from the day-end records and take-outs, never stored. */
export interface ProductionBinStock {
  factoryBin: string;
  /** The nets of the loads whose day-end weights are saved: gross − bags − empty pallets. */
  inKg: number;
  dustKg: number;
  voidsKg: number;
  /** Taken out for calibration, into the size silos. */
  outKg: number;
  /** in − dust − voids − out. Shown as it is, never clamped: a negative balance is a figure to check. */
  balanceKg: number;
  /**
   * The gross of the pallets weighed into it on days whose day-end weights aren't saved yet. Through the day only the gross is
   * tracked (production meeting, 4 Dec 2026: "first we only track gross weight ... net weight is pending for a day"): the RCN
   * is in the bin, but its net isn't known while the empty pallets' wood, the dust and the voids are still in the figure. Shown
   * beside the stock, never added to it. Gross already sent to the silos is no longer here (8 Dec 2026): a take-out may send
   * it before its net is known.
   */
  pendingGrossKg: number;
  /** Oldest first. */
  movements: ProductionBinMovement[];
}

/** Every production bin of a run's day-end loads, with its stock; in the order of the bin's name. */
export function productionBinStock(loads: LoadFacts[], records: DayEndFacts[], takeOuts: TakeOutFacts[]): ProductionBinStock[] {
  const bins = new Map<string, ProductionBinStock>();
  const bin = (name: string) => {
    const key = name.trim().toUpperCase();
    let b = bins.get(key);
    if (!b) { b = { factoryBin: key, inKg: 0, dustKg: 0, voidsKg: 0, outKg: 0, balanceKg: 0, pendingGrossKg: 0, movements: [] }; bins.set(key, b); }
    return b;
  };
  const groups = dayEndGroups(loads, records);
  for (const g of groups) {
    const b = bin(g.factoryBin);
    if (!g.record) { b.pendingGrossKg = kg2(b.pendingGrossKg + g.totals.grossKg); continue; }
    b.inKg = kg2(b.inKg + g.totals.netKg);
    b.movements.push({ date: g.date, kind: "in", kg: g.totals.netKg, ref: g.loadIds.join(", ") });
    const waste = kg2(g.totals.dustKg + g.totals.voidsKg);
    b.dustKg = kg2(b.dustKg + g.totals.dustKg);
    b.voidsKg = kg2(b.voidsKg + g.totals.voidsKg);
    if (waste) b.movements.push({ date: g.date, kind: "dust_voids", kg: -waste, ref: `${g.date} day end` });
  }
  // What a take-out put into the silos as net is what left the bin; gross still pending leaves the bin's pending gross.
  takeOutShares(groups, takeOuts).forEach((share, i) => {
    const t = takeOuts[i]!;
    const b = bin(t.factoryBin);
    b.outKg = kg2(b.outKg + share.netKg);
    b.pendingGrossKg = kg2(b.pendingGrossKg - share.pendingGrossKg);
    if (share.netKg) b.movements.push({ date: t.date, kind: "out", kg: -share.netKg, ref: t.id === undefined ? "" : `#${t.id}` });
  });
  for (const b of bins.values()) {
    b.balanceKg = kg2(b.inKg - b.dustKg - b.voidsKg - b.outKg);
    // Within a day: in first, then the day's dust and voids, then what was taken out.
    const order = { in: 0, dust_voids: 1, out: 2 } as const;
    b.movements.sort((x, y) => (x.date === y.date ? order[x.kind] - order[y.kind] : x.date.localeCompare(y.date)));
  }
  return [...bins.values()].sort((a, b) => a.factoryBin.localeCompare(b.factoryBin));
}

export interface TakeOutValues { date?: string; factoryBin?: string; kg?: string }

/**
 * Why a take-out can't be saved, or null. Not more than the production bin holds (the team's rule for any bin, 25 Nov 2026:
 * "it can't be allowed"), not even by a kilo: `balanceKg` is the bin's net stock before this take-out, `pendingGrossKg` the
 * gross in it still waiting for its day-end weights, which may be sent too (8 Dec 2026).
 */
export function takeOutError(v: TakeOutValues, balanceKg: number | null, pendingGrossKg = 0): string | null {
  const date = (v.date ?? "").trim();
  if (!date) return "A date is required.";
  // Not in the future (user, 4 Dec 2026), as a load's date: one day of slack for a screen in another time zone.
  if (date > rcnFutureLimit(todayIso())) return "The date sent to the silos can't be in the future.";
  const bin = (v.factoryBin ?? "").trim();
  if (!bin) return "Choose the production bin the RCN comes from.";
  const raw = (v.kg ?? "").trim();
  if (!raw) return "Enter the kg sent to the silos.";
  if (raw.startsWith("-")) return "The kg sent to the silos can't be negative.";
  const problem = numberProblem({ positive: true, unit: "kg" }, raw, "Kg sent to the silos");
  if (problem && !problem.soft) return problem.message;
  const kg = Number(raw);
  const net = Math.max(balanceKg ?? 0, 0);
  const gross = Math.max(pendingGrossKg, 0);
  if (kg > net + gross + 0.001) {
    const fmt = (x: number) => `${x.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
    const held = gross > 0 ? `${fmt(kg2(net + gross))} (${fmt(net)} net, ${fmt(gross)} gross waiting for its day-end weights)` : fmt(net);
    return `Production bin ${bin.toUpperCase()} holds ${held}, less than the ${fmt(kg)} sent to the silos. Check the kg.`;
  }
  return null;
}

/**
 * One line of the production bins table: one day in one production bin, read left to right as the floor works it (user,
 * 4 Dec 2026: "make bin only one table ... it should feel like a flow"): the gross that came in, the day-end weights that
 * make it net, what was sent to the silos that day, and what is left in the bin after.
 */
export interface ProductionBinDay<R extends DayEndFacts = DayEndFacts> {
  date: string;
  factoryBin: string;
  /** The day's pallets into the bin; null on a day that only sent RCN to the silos. */
  group: DayEndGroup<R> | null;
  /** Sent from this bin to the silos on this day, as net (a gross part once its day-end weights are saved). */
  sentKg: number;
  /** Sent on this day as gross whose net isn't known yet: in the silos, not counted off `leftKg` until it is. */
  sentPendingGrossKg: number;
  /** The bin's stock after this day: every saved net in, less dust, voids and what was sent, up to and including it. */
  leftKg: number;
}

/** Every day × production bin, newest first; each bin's `leftKg` runs oldest first, so its newest line is its stock now. */
export function productionBinDays<R extends DayEndFacts>(groups: DayEndGroup<R>[], takeOuts: TakeOutFacts[]): ProductionBinDay<R>[] {
  const days = new Map<string, ProductionBinDay<R>>();
  const day = (date: string, bin: string) => {
    const key = dayEndKey(date, bin);
    let d = days.get(key);
    if (!d) { d = { date, factoryBin: bin.trim().toUpperCase(), group: null, sentKg: 0, sentPendingGrossKg: 0, leftKg: 0 }; days.set(key, d); }
    return d;
  };
  for (const g of groups) day(g.date, g.factoryBin).group = g;
  takeOutShares(groups, takeOuts).forEach((share, i) => {
    const d = day(takeOuts[i]!.date, takeOuts[i]!.factoryBin);
    d.sentKg = kg2(d.sentKg + share.netKg);
    d.sentPendingGrossKg = kg2(d.sentPendingGrossKg + share.pendingGrossKg);
  });

  const left = new Map<string, number>();
  for (const d of [...days.values()].sort((a, b) => a.date.localeCompare(b.date))) {
    const t = d.group?.record ? d.group.totals : null;
    const change = (t ? t.netKg - t.dustKg - t.voidsKg : 0) - d.sentKg;
    d.leftKg = kg2((left.get(d.factoryBin) ?? 0) + change);
    left.set(d.factoryBin, d.leftKg);
  }
  return [...days.values()].sort((a, b) => (a.date === b.date ? a.factoryBin.localeCompare(b.factoryBin) : b.date.localeCompare(a.date)));
}

/**
 * Why sending several bins to the silos at once can't be saved, or null: each line as takeOutError judges one, against its
 * own bin's net stock and its gross waiting for day-end weights (`pendingOf`). A line with no kg is not sent; at least one must be.
 */
export function takeOutsError(date: string | undefined, lines: { factoryBin?: string; kg?: string }[], balanceOf: (bin: string) => number | null, pendingOf: (bin: string) => number = () => 0): string | null {
  const sent = lines.filter((l) => (l.kg ?? "").trim() !== "");
  if (sent.length === 0) return "Enter the kg to send from at least one production bin.";
  const bins = sent.map((l) => (l.factoryBin ?? "").trim().toUpperCase());
  const twice = bins.find((b, i) => b && bins.indexOf(b) !== i);
  if (twice) return `Production bin ${twice} is on two lines: put its kg on one.`;
  for (const l of sent) {
    const bin = (l.factoryBin ?? "").trim().toUpperCase();
    const problem = takeOutError({ date, factoryBin: l.factoryBin, kg: l.kg }, balanceOf(bin), pendingOf(bin));
    if (problem) return problem;
  }
  return null;
}
