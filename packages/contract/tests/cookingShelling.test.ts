/**
 * Phases 3–4 against the client's own numbers: "6. Cooking Process Report", "7. Shelling process Report", "13. Shelling
 * Machine Quality Reports", "11. Shell Waste Sample Report" and the document's worked examples.
 */
import { describe, expect, it } from "vitest";
import { boilerError, streamFromCategory, truckCategory, truckDateError, truckError, truckNetKg, truckProblems, truckStatus } from "../src/domain/byProducts.js";
import { siloStockLines, siloPool } from "../src/domain/calibration.js";
import { coolingCheck, coolingError, coolingSilosNow, coolingStockLines, cookRunError, cookerLoad, lotCoolingSilos, hoursBetween, lotBags, lotBagsError, lotBagsOf, lotCookFigures, lotSizes, lotStatus, nextCookingStep, nextLotCode, startLotError } from "../src/domain/cooking.js";
import { ENTRY_DEFS, ENTRY_KINDS, SHIFTS, durationHours, entryError, entryStarts, entryFieldProblems, entryFieldNotes, entryFollows, nextCooker, cookerClashes, isOpenEntry, lineRunFigures, entryFigures, entryNotes, machineSampleFigures, normalizeEntryValues, shellSampleFigures } from "../src/domain/lotEntries.js";
import { SHELLING_FORM_FIELDS, nextShellingStep, shellDustWorkedOut, shellingDayError, shellingDayNotes, shellingFigures } from "../src/domain/shelling.js";


describe("Cooking", () => {
  it("suggests the client's own Lot number: ANG · year · month letter · next of the month", () => {
    expect(nextLotCode("2026-07-20", [])).toBe("ANG26G01");
    expect(nextLotCode("2026-07-20", ["ANG26G15", "ANG26F30", "ANG26G09"])).toBe("ANG26G16");
    // The sheet's real suffixed Lots don't confuse it.
    expect(nextLotCode("2026-06-02", ["ANG26F20A", "ANG26F20B"])).toBe("ANG26F21");
  });

  it("total and bags as the doc's 20/07 Lot: 151,367 kg in 1,892 bags, and the sheet's ANG26E01", () => {
    const sizes = lotSizes([{ sizes: { Ap: "10456", A: "24209", AB: "24089", B: "24105", BC: "36135", C: "19632", D: "7209", E: "5532" } }]);
    expect(Object.values(sizes).reduce((a, b) => a + b, 0)).toBe(151_367);
    expect(Math.round(lotBags(151_367))).toBe(1892);
    expect(lotBags(20_017)).toBeCloseTo(250.2125, 4);
    // 7 Dec 2026: the Production Incharge types the No of Bags, as bags aren't always 80 kg; blank, the sheet's ÷ 80 stands.
    expect(lotBagsOf(20_017, "")).toEqual({ bags: lotBags(20_017), typed: false });
    expect(lotBagsOf(20_017, "260")).toEqual({ bags: 260, typed: true });
    // Required when a person types it: a whole number of bags above 0. Only an uploaded row may leave it to the formula.
    expect(lotBagsError("250")).toBeNull();
    expect(lotBagsError("")).toMatch(/Enter the No of bags/);
    expect(lotBagsError("", false)).toBeNull();
    expect(lotBagsError("abc")).toMatch(/must be a number/);
    expect(lotBagsError("250.5")).toMatch(/whole number/);
    expect(lotBagsError("0")).toMatch(/more than 0/);
    expect(lotBagsError("-3")).toMatch(/more than 0/);
  });

  it("can't cook more than the silos hold in total, or nothing at all", () => {
    expect(cookRunError({ date: "2026-07-20", code: "ANG26G16", sizes: { A: "101" } }, 100)).toMatch(/has 100 kg in the silos; 101 kg can.t be cooked/);
    expect(cookRunError({ date: "2026-07-20", code: "ANG26G16", sizes: { A: "60", B: "40" } }, 100)).toBeNull();
    expect(cookRunError({ date: "2026-07-20", code: "ANG26G16", sizes: {} }, 0)).toMatch(/at least one silo/);
    expect(cookRunError({ date: "2026-07-20", code: "", sizes: { A: "1" } }, 1)).toMatch(/Lot its number/);
  });

  it("takes cooked kg out of the silos and out of the line's closing", () => {
    const loads = [{ date: "2026-07-19", kg: 1500 }];
    const cooks = [{ date: "2026-07-20", kg: 900 }];
    const pool = siloPool(loads, cooks);
    expect(pool).toEqual({ inKg: 1500, cookedKg: 900, stockKg: 600, pendingGrossKg: 0 });
    const { cookDays } = lotCookFigures([{ date: "2026-07-20", sizes: { A: "900" }, adjustedKg: null }], []);
    const lines = siloStockLines(loads.map((l) => ({ ...l, batchCode: "R", factoryBin: "ANA-01" })), cookDays.map((d) => ({ ...d, batchCode: "R", lotCode: "ANG26G16", factoryBin: "ANA-01" })));
    expect(lines.map((d) => [d.date, d.openingKg, d.inKg, d.cookedKg, d.closingKg])).toEqual([["2026-07-19", 0, 1500, 0, 1500], ["2026-07-20", 1500, 0, 900, 600]]);
    expect(lines[1].sizes.A).toBe(900);
    expect(lines.at(-1)!.closingKg).toBe(pool.stockKg);
  });

  it("QC-4 decides by the newest approved check, and the Lot's status follows", () => {
    const check = (id: number, status: string, decision: string) => ({ id, status, decision, values: {} });
    expect(coolingCheck([check(1, "approved", "wait"), check(2, "approved", "ok")])).toBe("ok");
    expect(coolingCheck([check(1, "approved", "ok"), check(2, "submitted", "wait")])).toBe("waiting");
    expect(lotStatus({ inCooling: false, cooling: "not_checked", shellingDays: 0 })).toBe("cooking");
    expect(lotStatus({ inCooling: true, cooling: "wait", shellingDays: 0 })).toBe("cooling");
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 0 })).toBe("ready");
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 1 })).toBe("shelled");
  });

  it("warns, never refuses, when QC-4 comes under 24 hours", () => {
    expect(hoursBetween("2026-07-20T06:00", "2026-07-21T06:00")).toBe(24);
    const notes = (time: string) => entryNotes("qc4", { time, moisture: "9", tempC: "30" }, { date: "2026-07-21", coolingAt: "2026-07-20T10:00" });
    expect(notes("09:00")[0]).toMatch(/Only 23.0 hours/);
    expect(notes("10:00")).toEqual([]);
  });

  it("points each person at their own next job: there is no check after the cooker", () => {
    const base = { cookerLoads: 1, inCooling: false, cooling: "not_checked" as const };
    const wi = { canFloor: true, canCheck: true, canReview: true };
    const qfs = { canFloor: false, canCheck: true, canReview: false };
    expect(nextCookingStep({ ...wi, ...base, cookerLoads: 0 })).toBe("cooker_log");
    expect(nextCookingStep({ ...qfs, ...base, cookerLoads: 0 })).toBe("none");
    expect(nextCookingStep({ ...wi, ...base })).toBe("cooling");
    expect(nextCookingStep({ ...qfs, ...base })).toBe("none");
    expect(nextCookingStep({ ...qfs, ...base, inCooling: true })).toBe("qc4");
    expect(nextCookingStep({ ...wi, ...base, inCooling: true, cooling: "waiting" })).toBe("qc4");
    expect(nextCookingStep({ ...wi, ...base, inCooling: true, cooling: "ok" })).toBe("none");
  });

  it("an uploaded row's adjusted quantity is 0 or more, and counts toward the silo stock", () => {
    const row = (adjustedKg: string, stock = 5000) => cookRunError({ date: "2026-07-20", code: "ANG26G16", sizes: { A: "1000" }, adjustedKg }, stock);
    expect(row("")).toBeNull();
    expect(row("120")).toBeNull();
    expect(row("-1")).toMatch(/0 or more/);
    expect(row("abc")).toMatch(/0 or more/);
    // ANG26E02: 13,202 kg in sizes + 801 adjusted = the report's 14,003 Total Qty.
    expect(row("801", 1500)).toMatch(/has 1,500 kg in the silos; 1,801 kg can.t be cooked/);
  });
});

describe("starting a Lot, its kg from the cooker log (client, Dec 2026)", () => {
  it("asks only for the date and number; the kg per silo aren't known before cooking", () => {
    const lot = { date: "2026-12-04", code: "ANG26L01", factoryBin: "ANA-01" };
    expect(startLotError(lot, 1960, ["ANA-01", "ANA-02A"])).toBeNull();
    expect(startLotError({ ...lot, date: "" }, 1960)).toMatch(/date is required/);
    expect(startLotError({ ...lot, code: " " }, 1960)).toMatch(/Lot its number/);
    expect(startLotError({ ...lot, adjustedKg: "-5" }, 1960)).toMatch(/0 or more/);
    expect(startLotError({ ...lot, adjustedKg: "2000" }, 1960)).toMatch(/1,960 kg in the silos/);
  });

  it("is cooked from one of the run's production bins: the cooking report's BIN No", () => {
    const lot = { date: "2026-12-04", code: "ANG26L01" };
    expect(startLotError(lot, 1960, ["ANA-01"])).toMatch(/Choose the production bin/);
    expect(startLotError({ ...lot, factoryBin: "ana-01" }, 1960, ["ANA-01"])).toBeNull();
    expect(startLotError({ ...lot, factoryBin: "ANA-09" }, 1960, ["ANA-01", "ANA-03B"])).toBe("ANA-09 is not a production bin of this run. Its production bins are ANA-01, ANA-03B.");
  });

  it("adds up the cooker loads per size, as file 6 adds up file 17 (ANG26G17: A++ 10,415 kg)", () => {
    const loads = [
      { date: "2026-07-21", size: "App", kg: "801" }, { date: "2026-07-21", size: "App", kg: "802" },
      { date: "2026-07-22", size: "A++", kg: "801" }, { date: "2026-07-22", size: "DE", kg: "800" },
    ];
    const f = lotCookFigures([{ date: "2026-07-21", sizes: {}, adjustedKg: null }], loads);
    expect(f.source).toBe("cooker_log");
    expect(f.sizes.App).toBe(2404);
    expect(f.sizes.E).toBe(800);
    expect(f.totalKg).toBe(3204);
    expect(f.cookDays.map((d) => [d.date, d.cookedKg, d.sizes.App, d.sizes.E])).toEqual([["2026-07-21", 1603, 1603, 0], ["2026-07-22", 1601, 801, 800]]);
    expect(f.notes).toEqual([]);
  });

  it("takes the adjusted quantity out of the silos with the rest (the Excel shells it too: ANG26E02 14,003 kg)", () => {
    const f = lotCookFigures([{ date: "2026-05-11", sizes: {}, adjustedKg: "801" }], [{ date: "2026-05-11", size: "A", kg: "3680" }]);
    expect(f).toMatchObject({ totalKg: 4481, adjustedKg: 801 });
    expect(f.cookDays).toEqual([{ date: "2026-05-11", sizes: expect.objectContaining({ A: 3680 }), cookedKg: 3680, adjustedKg: 801 }]);
  });

  it("uses an uploaded report's sizes when there is no cooker log, as the May to July Lots", () => {
    const f = lotCookFigures([{ date: "2026-05-08", sizes: { A: "6323", AB: "680" }, adjustedKg: null }], []);
    expect(f).toMatchObject({ source: "cooking_report", totalKg: 7003 });
    expect(f.cookDays.map((d) => [d.date, d.cookedKg, d.sizes.A, d.sizes.AB])).toEqual([["2026-05-08", 7003, 6323, 680]]);
    expect(lotCookFigures([{ date: "2026-12-04", sizes: {}, adjustedKg: null }], []).source).toBe("none");
  });

  it("says where the report and the cooker log disagree, keeps both, and uses the cooker log (ANG26I01's AB)", () => {
    const f = lotCookFigures([{ date: "2026-09-01", sizes: { AB: "22468" }, adjustedKg: null }], [{ date: "2026-09-01", size: "AB", kg: "23272" }]);
    expect(f.sizes.AB).toBe(23_272);
    expect(f.notes).toEqual(["Size AB (23 mm): the cooking report says 22,468 kg, the cooker log adds up to 23,272 kg. The cooker log is used."]);
  });

  it("reads a saved cooker log line", () => {
    expect(cookerLoad({ date: "2026-12-04", values: { size: "B", kg: "800", cookerNo: "2" } })).toEqual({ date: "2026-12-04", size: "B", kg: "800", silo: "" });
  });
});

describe("a new cooker load starts filled in (user, 8 Dec 2026)", () => {
  const now = new Date(2026, 11, 8, 9, 5);

  it("starts the first load at cooker 1, the time now and file 17's 3 bar", () => {
    expect(entryStarts("cooker_log", now)).toEqual({ cookerNo: "1", start: "09:05", pressureBar: "3", kg: "800", tempC: "110" });
  });

  it("follows on from the last load: the next cooker no, its size and temperature, the time now", () => {
    expect(entryStarts("cooker_log", now, { cookerNo: "7", size: "C", tempC: "112", start: "08:00" })).toEqual({ cookerNo: "8", size: "C", start: "09:05", pressureBar: "3", kg: "800", tempC: "112", siloName: "C1" });
    // A size cooked hot in file 17 starts at its own usual temperature when the last load gave none.
    expect(entryStarts("cooker_log", now, { cookerNo: "2", size: "E" }).tempC).toBe("112");
    // A cooker no that isn't a number is kept as typed, not counted on.
    expect(entryStarts("cooker_log", now, { cookerNo: "C-2" }).cookerNo).toBe("C-2");
  });

  it("runs 14 cookers side by side: a load saves without its Stop and goes into the next free cooker (client, 8 Dec 2026)", () => {
    expect(nextCooker("3")).toBe("4");
    expect(nextCooker("14")).toBe("1");
    expect(nextCooker(undefined)).toBe("1");
    expect(nextCooker("3", ["4", "5"])).toBe("6");
    expect(nextCooker("C-2")).toBe("C-2");
    expect(entryStarts("cooker_log", now, { cookerNo: "13" }, ["14", "1"]).cookerNo).toBe("2");
    const load = { cookerNo: "4", size: "B", start: "09:00", tempC: "110", pressureBar: "3", binNo: "ANA-01", siloName: "B2", gateNo: "1", kg: "800" };
    expect(entryError("cooker_log", { date: "2026-12-08", values: load })).toBeNull();
    expect(isOpenEntry({ kind: "cooker_log", status: "approved", values: load })).toBe(true);
    expect(isOpenEntry({ kind: "cooker_log", status: "approved", values: { ...load, stop: "09:30" } })).toBe(false);
    expect(isOpenEntry({ kind: "cooker_log", status: "rejected", values: load })).toBe(false);
    expect(entryFigures("cooker_log", load)[0]!.value).toBe("Still cooking");
    // A busy cooker, or one the factory doesn't have, is warned about, never refused.
    expect(entryNotes("cooker_log", load, { busy: ["4"] })).toEqual([expect.stringMatching(/Cooker 4 still has a load cooking/)]);
    expect(entryNotes("cooker_log", { ...load, cookerNo: "15" }, {})).toEqual([expect.stringMatching(/14 cookers, 1 to 14/)]);
  });

  it("warns of a cooker already in use, across every Lot of the run, but never refuses: file 17 does it in 116 of 118 Lots (9 Dec 2026)", () => {
    const at = (lotCode: string, cookerNo: string, start: string, stop = "", date = "2026-12-09") =>
      ({ lotCode, date, values: { cookerNo, size: "Ap", start, stop, tempC: "110", pressureBar: "3", binNo: "ANA-10", siloName: "A+", gateNo: "1", kg: "800" } });
    const others = [at("ANG26L02", "2", "20:01"), at("ANG26L01", "5", "19:00", "19:30"), at("ANG26L01", "6", "23:50", "00:20")];
    // Still cooking in cooker 2 (another Lot): a load put in it now clashes.
    expect(cookerClashes("2026-12-09", at("ANG26L03", "2", "20:10").values, others).map((o) => o.lotCode)).toEqual(["ANG26L02"]);
    // Typed after the fact: Start–Stop overlapping a stopped load, past midnight included.
    expect(cookerClashes("2026-12-09", at("X", "5", "19:20", "19:45").values, others)).toHaveLength(1);
    expect(cookerClashes("2026-12-09", at("X", "5", "19:30", "20:00").values, others)).toHaveLength(0);
    expect(cookerClashes("2026-12-10", at("X", "6", "00:10", "00:40").values, others)).toHaveLength(1);
    expect(cookerClashes("2026-12-09", at("X", "3", "20:10").values, others)).toHaveLength(0);
    const note = entryNotes("cooker_log", at("X", "2", "20:10").values, { date: "2026-12-09", loads: others });
    expect(note).toEqual([expect.stringMatching(/^Cooker 2 already has a load in it then \(Lot ANG26L02, A\+ \(25 mm\), 20:01 – still cooking\)/)]);
    expect(entryError("cooker_log", { date: "2026-12-09", values: at("X", "2", "20:10").values })).toBeNull();
  });

  it("starts a QC-4 check at the time now", () => {
    expect(entryStarts("qc4", now)).toEqual({ time: "09:05" });
  });

  it("fills in the cooling silo from the size, and only warns when it is one the size never went into", () => {
    // File 17: A++ went into A++ every time; B into B2, B1, B3, AB or C2.
    expect(entryFollows("cooker_log", "size", "App", {})).toEqual({ siloName: "A++" });
    expect(entryFollows("cooker_log", "size", "B", { size: "App", siloName: "A++" })).toEqual({ siloName: "B2" });
    // A silo the person chose stays.
    expect(entryFollows("cooker_log", "size", "B", { size: "App", siloName: "C3" })).toEqual({});
    expect(entryFieldNotes("cooker_log", { size: "B", siloName: "AB" })).toEqual({});
    expect(entryFieldNotes("cooker_log", { size: "App", siloName: "B1" }).siloName).toMatch(/Size A\+\+ usually goes into cooling silo A\+\+, not B1/);
    // The warning is saved with the line's notes, and never stops it.
    const load = { cookerNo: "1", size: "App", start: "09:00", stop: "09:30", tempC: "110", pressureBar: "3", binNo: "ANA-01", siloName: "B1", gateNo: "1", kg: "800" };
    expect(entryNotes("cooker_log", load, {})).toEqual([expect.stringMatching(/not B1/)]);
    expect(entryError("cooker_log", { date: "2026-12-08", values: load })).toBeNull();
  });

  it("only warns about settings outside file 17's: every value still saves", () => {
    const load = { cookerNo: "1", size: "B", start: "09:00", stop: "09:30", tempC: "110", pressureBar: "3", binNo: "ANA-01", siloName: "B1", gateNo: "1", kg: "800" };
    expect(entryNotes("cooker_log", load, {})).toEqual([]);
    const odd = { ...load, cookerNo: "x", tempC: "125", pressureBar: "4", kg: "1500" };
    expect(entryNotes("cooker_log", odd, {}).join(" ")).toMatch(/not a number.*125 °C.*4 bar.*1,500 kg/);
    expect(entryError("cooker_log", { date: "2026-12-08", values: odd })).toBeNull();
  });

  it("is only the cooker log's: other records start empty", () => {
    expect(entryStarts("qc6", now)).toEqual({});
  });
});

describe("Shelling's day record", () => {
  it("reproduces the doc's 21/07 to the kg", () => {
    const f = shellingFigures({ inputKg: "151367", wholesKg: "36987.7", piecesKg: "1139.2", rejectionKg: "428.9", oilKg: "192.8", blackRejectionKg: "780.6", firstPassUncutKg: "9820.6", finalUncutKg: "500" });
    expect(f.goodKg).toBeCloseTo(38_126.9, 2);
    expect(f.yieldPct.toFixed(2)).toBe("25.19");
    expect(f.finalKg).toBeCloseTo(39_529.2, 2);
    expect(f.shellDustKg).toBeCloseTo(2_270.505, 3);
    expect(f.shellKg).toBeCloseTo(109_567.295, 3);
    expect(f.wholesPct.toFixed(1)).toBe("97.0");
  });

  it("takes a typed shell dust over the 1.5 %, as the client's weighed ANG26H02 (updated file 7) shows", () => {
    const day = { inputKg: "136839", wholesKg: "35150.8", piecesKg: "47.3", rejectionKg: "859.2", blackRejectionKg: "989" };
    const typed = shellingFigures({ ...day, shellDustKg: "1742" });
    expect(typed.shellDustKg).toBe(1742);
    expect(typed.shellKg).toBeCloseTo(98_050.7, 3); // the sheet's own Shell
    // Blank, it is worked out: 1.5 % of the input.
    expect(shellingFigures(day).shellDustKg).toBeCloseTo(2052.585, 3);
    expect(shellDustWorkedOut("136839")).toBeCloseTo(2052.585, 3);
    expect(shellingDayError({ date: "2026-08-01", ...day, shellDustKg: "abc" })).toMatch(/Shell dust must be a number/);
    expect(shellingDayNotes({ ...day, shellDustKg: "1742" }, 200_000)).toEqual([]);
    expect(shellingDayNotes({ ...day, shellDustKg: "10000" }, 200_000).join()).toMatch(/usually 0.5–4 %/);
  });

  it("reproduces the client's own row for ANG26E01 on every calculated column", () => {
    const f = shellingFigures({ inputKg: "20017", wholesKg: "4956.3", piecesKg: "244.1", rejectionKg: "440", oilKg: "65.3", blackRejectionKg: "121.1", firstPassUncutKg: "1782.7", finalUncutKg: "150" });
    expect(f.goodKg).toBeCloseTo(5200.4, 3);
    expect(f.finalKg).toBeCloseTo(5826.8, 3);
    expect(f.shellDustKg).toBeCloseTo(300.255, 3);
    expect(f.shotLbs).toBeCloseTo(45.81818174551632, 8);
    expect(f.yieldPct).toBeCloseTo(25.9799, 3);
    expect(f.realisationPct).toBeCloseTo(29.1093, 3);
    expect(f.wholesPct).toBeCloseTo(95.3061, 3);
    expect(f.brokensPct).toBeCloseTo(4.6939, 3);
    expect(f.uncutPct).toBeCloseTo(8.9059, 3);
    expect(f.finalUncutPct).toBeCloseTo(0.7494, 3);
  });

  it("refuses a day that can't be real, and only notes what the client's own file does", () => {
    expect(shellingDayError({ date: "2026-07-21", inputKg: "", wholesKg: "1" })).toMatch(/input kg/);
    expect(shellingDayError({ date: "2026-07-21", inputKg: "100" })).toMatch(/at least one output/);
    expect(shellingDayError({ date: "2026-07-21", inputKg: "100", wholesKg: "99" })).toMatch(/more than the input/);
    expect(shellingDayError({ date: "2026-07-21", inputKg: "100", wholesKg: "-1" })).toMatch(/Wholes must be/);
    // ANG26F10: 110,708 kg cooked, 132,565 kg shelled over two rows. Real, so a note and no refusal.
    const over = { date: "2026-06-15", inputKg: "132565", wholesKg: "30000" };
    expect(shellingDayError(over)).toBeNull();
    expect(shellingDayNotes(over, 110_708)[0]).toMatch(/Only 110,708 kg of this Lot is left/);
    expect(shellingDayNotes({ inputKg: "10", firstPassUncutKg: "1", finalUncutKg: "2" }, 10)[0]).toMatch(/Final uncut is more/);
    // The form no longer asks for first-pass uncut (8 Dec 2026), so a day without one isn't flagged for it.
    expect(SHELLING_FORM_FIELDS.map(([k]) => k)).not.toContain("firstPassUncutKg");
    expect(shellingDayNotes({ inputKg: "10", finalUncutKg: "2" }, 10)).toEqual([]);
    expect(SHIFTS).toEqual(["A", "B", "C"]);
  });

  it("walks the floor through its steps, then the checks", () => {
    const none = { days: 0, lineRuns: 0, qc5: 0, qty1: 0, qc6: 0 };
    expect(nextShellingStep({ canFloor: true, canCheck: true, ...none })).toBe("day");
    expect(nextShellingStep({ canFloor: true, canCheck: true, ...none, days: 1 })).toBe("line_run");
    expect(nextShellingStep({ canFloor: false, canCheck: true, ...none })).toBe("qc5");
    expect(nextShellingStep({ canFloor: false, canCheck: true, ...none, qc5: 1 })).toBe("qty1");
    expect(nextShellingStep({ canFloor: false, canCheck: true, ...none, qc5: 1, qty1: 1 })).toBe("qc6");
    expect(nextShellingStep({ canFloor: true, canCheck: true, days: 1, lineRuns: 1, qc5: 1, qty1: 1, qc6: 1 })).toBe("none");
  });
});

describe("the checks on the line", () => {
  it("machine frequency: kg per hour = g/min × 0.06, the sheet's 5,430 → 325.8", () => {
    expect(entryFigures("qc5_frequency", { gramsPerMin: "5430" })[0]).toEqual({ label: "Kg per hour", value: "325.8" });
  });

  it("machine sample: the sheet's first row, knife marks among the wholes and out of the sum", () => {
    const row = { sampleG: "1000", wholesG: "189", piecesG: "1", buttsG: "0", knifeMarkG: "20", uncutG: "130", unscoopWholesG: "129", unscoopPiecesG: "13", shellG: "538" };
    const f = machineSampleFigures(row);
    expect(f).toMatchObject({ totalKernels: 210, errorG: 0 });
    expect(f.wholesPct).toBeCloseTo(90, 6);
    expect(f.uncutPct).toBeCloseTo(13, 6);
    expect(f.unscoopPct).toBeCloseTo(14.2, 6);
    expect(f.knifeMarkPct).toBeCloseTo(9.5238, 3);
    expect(f.piecesPct).toBeCloseTo(0.4762, 3);
    // 90 % is under the doc's 95 % target: an alert, and it adds up, so only one note.
    expect(entryNotes("qc5_capacity", row, {})).toEqual([expect.stringMatching(/below the 95 % target/)]);
  });

  it("shell sample: unscoop counts 0.4, uncut 0.28, rejection nothing, on the sheet's real rows", () => {
    const pct = (v: Record<string, string>) => shellSampleFigures({ sampleG: "1000", ...v }).kernelPct;
    expect(pct({ brokensG: "5", uncutG: "7", shellG: "988" })).toBeCloseTo(0.696, 6);
    expect(pct({ wholeG: "5", brokensG: "8", unscoopG: "5", uncutG: "12", shellG: "970" })).toBeCloseTo(1.836, 6);
    expect(pct({ rejectionG: "25", unscoopG: "10", uncutG: "30" })).toBeCloseTo(1.24, 6);
    expect(shellSampleFigures({ sampleG: "1000", brokensG: "5", uncutG: "7", shellG: "988" }).kernelLbs).toBeCloseTo(1.2274656, 8);
  });

  it("alerts above 0.5 % kernel in the shell, the doc's 0.78 % of 21/07, and the shell still moves on", () => {
    const notes = entryNotes("qc6", { sampleG: "1000", brokensG: "7.8", shellG: "992.2" }, {});
    expect(notes).toEqual([expect.stringMatching(/0.78 % kernel left in the shell, above 0.5 %/)]);
    expect(ENTRY_DEFS.qc6.decision).toBeUndefined();
  });

  it("line run: duration and uncut %, the sheet's line A++: 06:25–12:00, 700 of 8,010 kg", () => {
    expect(durationHours("06:25", "12:00")).toBeCloseTo(5.583, 3);
    expect(durationHours("22:00", "02:00")).toBe(4);
    // Cutting Hrs and Gap Time (7 Dec 2026): file 23's first row, ANG26H12 line A++: 5.58 + 3.67 = 9.25 h; 16 − 9.25 = 6.75 h.
    const a1 = { start: "06:25", end: "12:00", inputKg: "8010", uncutKg: "700", uncutStart: "12:00", uncutEnd: "15:40" };
    expect(entryFigures("line_run", a1).map((f) => f.value)).toEqual(["5.58 h", "8.7 %", "3.67 h", "9.25 h", "6.75 h"]);
    expect(lineRunFigures(a1)).toMatchObject({ cuttingH: 9.25, gapH: 6.75 });
    // A breakdown is time off the line: 1:54 is 1.9 h (the sheet takes off only 0.08 h there).
    expect(lineRunFigures({ ...a1, breakdown: "01:54" }).gapH).toBeCloseTo(4.85, 10);
    // No uncut re-run: cutting is the run alone.
    expect(lineRunFigures({ start: "06:25", end: "12:00" })).toMatchObject({ uncutDurationH: null, cuttingH: 5.583333333333333 });
    expect(lineRunFigures({ start: "06:25" })).toMatchObject({ cuttingH: null, gapH: null });
  });

  it("every kind's form refuses what it must, in words a person can follow", () => {
    // 7 Dec 2026: each problem by its own field, so the form shows it under its box (QC-4 with "asa" as moisture).
    expect(entryFieldProblems("qc4", { date: "2026-07-21", values: { time: "13:00", moisture: "asa", tempC: "30" }, decision: "ok" })).toEqual({ moisture: "Moisture (%) must be a number, 0 or more." });
    expect(entryFieldProblems("qc4", { date: "", values: { moisture: "25" } })).toEqual({
      date: "A date is required.", time: "Enter time of the check.", moisture: "Moisture must be a number between 0 and 20.", tempC: "Enter temperature.", decision: "Choose OK or Wait.",
    });
    expect(entryError("qc4", { date: "2026-07-21", values: { time: "13:00", moisture: "9", tempC: "30" }, decision: "ok" })).toBeNull();
    expect(entryError("cooker_log", { date: "2026-07-20", values: { size: "A", cookerNo: "1", siloName: "B1", gateNo: "1", start: "06:00", stop: "aa", tempC: "90", pressureBar: "2", binNo: "ANA-01", kg: "800" } })).toMatch(/Stop must be a time/);
    const log = { size: "A", start: "06:00", stop: "07:00", tempC: "90", pressureBar: "2", cookerNo: "1", siloName: "B1", gateNo: "2", kg: "800", binNo: "ANA-01" };
    expect(entryError("cooker_log", { date: "2026-07-20", values: log }, ["A"])).toBeNull();
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, cookerNo: "" } }, ["A"])).toMatch(/cooker no/i);
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, siloName: "" } }, ["A"])).toMatch(/cooling silo/i);
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, siloName: "S1" } }, ["A"])).toMatch(/Cooling silo must be one of A\+\+, A\+, A1/);
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, gateNo: "4" } }, ["A"])).toMatch(/Gate must be one of 1, 2, 3/);
    // The Lot's kg come from its cooker loads (Dec 2026): each needs its kg, and may be any of the 9 sizes.
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, kg: "" } }, ["A"])).toMatch(/quantity/i);
    // All 8,113 lines of file 17 name their production bin.
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, binNo: "" } }, ["A"])).toMatch(/production bin/i);
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, size: "B" } }, ["A"])).toBeNull();
    // 7 Dec 2026: a cook takes 16–49 min on the sheet's 7,539 loads. The same Start and Stop is refused; outside the range
    // only warned (and saved), past midnight included, as 385 real loads run past it.
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, start: "18:20", stop: "18:20" } }, ["A"])).toMatch(/Stop can't be the same/);
    expect(entryError("cooker_log", { date: "2026-07-20", values: { ...log, start: "18:20", stop: "20:20" } }, ["A"])).toBeNull();
    expect(entryNotes("cooker_log", { start: "18:20", stop: "20:20" }, {})).toEqual([expect.stringMatching(/Running time 2 h: .*16–49 min/)]);
    expect(entryFigures("cooker_log", { start: "18:20", stop: "20:20" })).toEqual([{ label: "Running time", value: "2 h", alert: true }]);
    expect(entryNotes("cooker_log", { start: "23:50", stop: "00:20" }, {})).toEqual([]);
    expect(entryFigures("cooker_log", { start: "23:50", stop: "00:20" })).toEqual([{ label: "Running time", value: "30 min", alert: false }]);
    expect(entryNotes("cooker_log", { start: "18:20", stop: "08:20" }, {})).toEqual([expect.stringMatching(/14 h, past midnight/)]);
    expect(entryError("qc4", { date: "2026-07-21", values: { time: "10:00", moisture: "25", tempC: "30" }, decision: "ok" })).toMatch(/between 0 and 20/);
    expect(entryError("qc4", { date: "2026-07-21", values: { time: "10:00", moisture: "9", tempC: "30" }, decision: "no" })).toMatch(/Choose OK or Wait/);
    expect(entryError("line_run", { date: "2026-07-21", values: { line: "Z9", size: "A", inputKg: "1", start: "06:00", end: "07:00" } })).toMatch(/not one of the 14 lines/);
    expect(entryError("qty1", { date: "2026-07-21", values: { line: "A1", kg: "1", repassed: "Maybe" } })).toMatch(/Repassed\? must be one of Yes, No/);
    expect(entryError("qc6", { date: "", values: {} })).toMatch(/date is required/);
  });

  it("reads a size as a sheet writes it, and keeps only the kind's own fields", () => {
    expect(normalizeEntryValues("cooker_log", { size: "DE", cookerNo: " 2 ", junk: "x" })).toEqual({ size: "E", cookerNo: "2" });
    expect(normalizeEntryValues("cooker_log", { size: "App" })).toEqual({ size: "App" });
  });

  it("every kind names its workbook sheet — the sorter's two on the client's one file 12 — and only a check with a decision asks for one", () => {
    expect(new Set(ENTRY_KINDS.map((k) => ENTRY_DEFS[k].sheet)).size).toBe(ENTRY_KINDS.length - 1);
    expect(ENTRY_DEFS.qc7_before.sheet).toBe(ENTRY_DEFS.qc7_after.sheet);
    // QC-8 too (8 Dec 2026): the Flow Chart sends its "No" back into the Borma.
    expect(ENTRY_KINDS.filter((k) => ENTRY_DEFS[k].decision)).toEqual(["qc4", "qc7_after", "qc8"]);
  });
});

describe("by-products", () => {
  it("file 15's Category says the waste; one the app doesn't follow is none, and shell is file 16's", () => {
    expect(["Calibration Dust", "cooking waste water", "Shell Dust", "Black Rejection", "Dust & voids"].map(streamFromCategory)).toEqual(["dust_voids", "waste_water", "shell_dust", "black_rejection", "dust_voids"]);
    expect([streamFromCategory("Factory Waste"), streamFromCategory("Shell"), streamFromCategory("")]).toEqual([null, null, null]);
    // A category typed before that names another waste (or none) reads back as the truck's own stream word.
    expect([truckCategory("dust_voids", "Processing"), truckCategory("dust_voids", ""), truckCategory("waste_water", "Cooking Waste Water")]).toEqual(["Calibration Dust", "Calibration Dust", "Cooking Waste Water"]);
  });

  it("the doc's truck: tare 20,850 → gross 47,570 = net 26,720 kg", () => {
    expect(truckNetKg({ tareKg: "20850", grossKg: "47570" })).toBe(26_720);
    expect(truckNetKg({ tareKg: "20850" })).toBeNull();
  });

  it("moves through the gate procedure as it is filled in", () => {
    expect(truckStatus({})).toBe("at_gate");
    expect(truckStatus({ documentsChecked: true })).toBe("documents_checked");
    expect(truckStatus({ documentsChecked: true, tareKg: "1" })).toBe("tare_weighed");
    expect(truckStatus({ documentsChecked: true, tareKg: "1", grossKg: "2" })).toBe("weighed");
    // Both weights and the vendor close it: a whole row of file 14 (no gate pass in any client file, 9 Dec 2026).
    expect(truckStatus({ documentsChecked: true, tareKg: "1", grossKg: "2", buyer: "GI2E" })).toBe("closed");
    expect(truckStatus({ documentsChecked: true, tareKg: "1", buyer: "GI2E" })).toBe("tare_weighed");
  });

  it("checks a dispatch truck's fields as typed: red can't be right, amber only warns (ranges from file 14)", () => {
    const today = "2026-12-09";
    const p = (v: object) => truckProblems({ stream: "dust_voids", date: today, ...v }, today);
    expect(truckDateError("2026-12-10", today)).toMatch(/future/);
    expect(truckDateError(today, today)).toBeNull();
    expect(p({ date: "2026-12-10" }).date).toEqual({ message: "The date can't be in the future.", soft: false });
    // The tracker's own rows are fine: truck 2085KA01, slip 836, 10,920 → 17,610 kg, 80,000 CFA.
    expect(p({ truckNo: "2085KA01", slipNo: "836", tareKg: "10920", grossKg: "17610", price: "80000" })).toEqual({});
    expect(p({ truckNo: "ABC" }).truckNo?.soft).toBe(true);
    expect(p({ slipNo: "12a" }).slipNo).toMatchObject({ soft: true, message: expect.stringMatching(/number only/) });
    expect(p({ tareKg: "abc" }).tareKg).toMatchObject({ soft: false, message: expect.stringMatching(/Empty weight must be a number/) });
    expect(p({ tareKg: "8000", grossKg: "8000" }).grossKg).toMatchObject({ soft: false, message: expect.stringMatching(/loaded truck must weigh more/) });
    expect(p({ tareKg: "8000", grossKg: "30000" }).grossKg?.soft).toBe(true);
    expect(p({ price: "500000" }).price?.soft).toBe(true);
    // Black rejection has no weighbridge register: no usual range, only what can't be right.
    expect(truckProblems({ stream: "black_rejection", tareKg: "1000", grossKg: "90000" }, today)).toEqual({});
  });

  it("weighing opens only after the documents; no store holds a truck back (9 Dec 2026: only the trucks are tracked)", () => {
    const truck = { stream: "shell", date: "2026-07-20", truckNo: "2040KB01" };
    const err = (v: object) => truckError({ ...truck, ...v });
    expect(err({})).toBeNull();
    expect(err({ tareKg: "20850" })).toMatch(/documents are checked" before weighing/);
    // Either weight may come first: the form asks for the loaded weight first (9 Dec 2026).
    expect(err({ documentsChecked: true, grossKg: "47570" })).toBeNull();
    expect(truckStatus({ documentsChecked: true, grossKg: "47570" })).toBe("gross_weighed");
    expect(err({ documentsChecked: true, tareKg: "47570", grossKg: "20850" })).toMatch(/loaded truck must weigh more than the empty/);
    expect(err({ documentsChecked: true, tareKg: "20850", grossKg: "47570", buyer: "Revata" })).toBeNull();
    expect(err({ stream: "waste_water", documentsChecked: true, tareKg: "6350", grossKg: "12050", buyer: "BECO" })).toBeNull();
  });

  it("a boiler reading needs its kg; no shell silo stock holds it back", () => {
    expect(boilerError({ date: "2026-05-20", shellKg: "7000" })).toBeNull();
    expect(boilerError({ date: "2026-05-20", shellKg: "" })).toMatch(/Enter the shell consumed/);
    expect(boilerError({ date: "2026-05-20", shellKg: "1", runningHours: "25" })).toMatch(/between 0 and 24/);
  });
});

describe("the cooling silos", () => {
  const loads = [
    { date: "2026-07-21", size: "App", kg: "801", silo: "A++" }, { date: "2026-07-21", size: "B", kg: "800", silo: "B2" },
    { date: "2026-07-21", size: "B", kg: "802", silo: "AB" }, { date: "2026-07-22", size: "B", kg: "799", silo: "B2" },
  ];

  it("reads a Lot's cooling silos from its cooker loads, in the silos' own order (file 17: size B into B2 and AB)", () => {
    expect(lotCoolingSilos(loads)).toEqual([{ silo: "A++", kg: 801, loads: 1 }, { silo: "AB", kg: 802, loads: 1 }, { silo: "B2", kg: 1599, loads: 2 }]);
    expect(cookerLoad({ date: "2026-07-21", values: { size: "B", kg: "800", siloName: " B2 " } }).silo).toBe("B2");
  });

  it("puts a Lot in on its cooking days and takes it out as it is shelled, as the Daily production report (ANG26E01)", () => {
    const lines = coolingStockLines(
      [{ date: "2026-05-08", batchCode: "R", lotCode: "ANG26E01", kg: 20_017 }, { date: "2026-05-11", batchCode: "R", lotCode: "ANG26E02", kg: 14_003 }],
      [{ date: "2026-05-09", batchCode: "R", lotCode: "ANG26E01", kg: 20_017 }],
    );
    expect(lines.map((l) => [l.date, l.kind, l.lotCode, l.openingKg, l.closingKg])).toEqual([
      ["2026-05-08", "in", "ANG26E01", 0, 20_017], ["2026-05-09", "out", "ANG26E01", 20_017, 0], ["2026-05-11", "in", "ANG26E02", 0, 14_003],
    ]);
  });

  it("holds each silo's kg until its Lot is shelled; a Lot part shelled is listed apart", () => {
    const now = coolingSilosNow([
      { code: "L1", loads, shelledKg: 0, leftToShellKg: 3202 },
      { code: "L2", loads: [{ date: "2026-07-22", size: "A", kg: "500", silo: "B2" }], shelledKg: 0, leftToShellKg: 500 },
      { code: "L0", loads: [{ date: "2026-07-20", size: "A", kg: "900", silo: "C1" }], shelledKg: 400, leftToShellKg: 500 },
      { code: "L9", loads: [{ date: "2026-07-19", size: "A", kg: "900", silo: "D" }], shelledKg: 900, leftToShellKg: 0 },
    ]);
    expect(now.silos.find((s) => s.silo === "B2")).toEqual({ silo: "B2", kg: 2099, lotCodes: ["L1", "L2"] });
    expect(now.silos.map((s) => s.silo)).toEqual(["A++", "AB", "B2"]);
    expect(now.beingShelled).toEqual([{ lotCode: "L0", leftKg: 500 }]);
  });

  it("asks only when cooking finished: the silos come from the cooker log", () => {
    expect(coolingError({ date: "2026-07-22", time: "06:30" })).toBeNull();
    expect(coolingError({ date: "2026-07-22", time: "" })).toMatch(/time cooking finished/);
  });
});
