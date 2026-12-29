#!/usr/bin/env python3
"""Derives the usual range of every typed warehouse and production number from the client's real 2026 workbooks (user, 26 Nov 2026: "take a
reference from the Excel files, reasonable ranges, not random odd ones"). Writes:

  packages/contract/src/data/fieldRanges.ts   the ranges the forms warn outside of (generated: do not hand-edit)
  docs/FIELD_RANGES.md                        the same ranges as a table, with where each comes from

One rule for every measure, so no range is picked by eye:
  1. Pool every real reading of the measure from every sheet that records it (a blank, and a 0 where 0 means "not
     recorded", is left out).
  2. Keep the middle 98 %: the 1st to the 99th percentile. A one-off slip (nut count 1,777, moisture 91 %) can't stretch
     the range, and 98 % of real readings fall inside it.
  3. Widen both ends by 10 % of that spread, for the readings a new season brings.
  4. Round outward to a round step: 1, 2 or 5 × a power of ten, about a tenth of the spread (moisture to 1 %, kg to
     1,000 kg…). Never below the measure's physical floor (0).
A usual range needs more than FEW readings. A measure the client has recorded on only a few days so far (machine and manual
peeling, 11 Dec 2026) goes through the same rule but into EARLY_RANGES, so nobody mistakes it for a settled one: run this again
when the files have more days, and it moves up by itself.
A value outside the range is only WARNED about: every plausible value still saves (Nov 2026, the team).

Run from the repo root:  python tools/derive-field-ranges.py   (add --check to fail when the committed files are stale).
Needs openpyxl, and pyxlsb for the manual peeling workbook.
"""
import math
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
SHEETS = ROOT / "docs/Procurement/new sheets"
PRODUCTION = ROOT / "docs/Production"
UPDATED_PRODUCTION = ROOT / "docs/updated-production-files"
OUT_TS = ROOT / "packages/contract/src/data/fieldRanges.ts"
OUT_MD = ROOT / "docs/FIELD_RANGES.md"

# (file, sheet, header row) — the header row as the importers read it; data starts on the row after.
TR = ("ANAGROCI DATA PROCUREMENT 2026.xlsx", "Truck Reception", 1)
WR = ("ANAGROCI DATA PROCUREMENT 2026.xlsx", "Warehouse Receiving", 1)
DB = ("ANAGROCI DATA PROCUREMENT 2026.xlsx", "Drying Batch", 1)
AL = ("ANAGROCI DATA PROCUREMENT 2026.xlsx", "Warehouse activity Ledger", 1)
DI = ("Suppliers Offloading_Bouake Warehouse Report.xlsx", "DISCHARGEMENT", 4)
CH = ("Dispatch RCN from Bouake Warehouse Report.xlsx", "CHARGEMENT", 4)
YK = ("Bouake RCN Receiving at Factory Report.xlsx", "Bouake Stock Reciving", 6)
# Production's intake (30 Nov 2026, user: the production intake forms get the same ranges): its tally sheet (one row per
# pallet on the scale; the empty pallets' weighings, dust and voids on the load's rows) and its quality report (one row per
# load's sample). A fourth element names the folder, when it isn't procurement's.
PT = ("19.RCN Receipts Tally Sheet.xlsx", "Online", 2, PRODUCTION)
PQ = ("2. Input RCN Quality report.xlsx", "2. Input RCN Quality report", 2, PRODUCTION)
# The warehouse's side of a load given to production: one row per BTM (and source bin), its net weighed at issue.
IP = ("Factory Warehouse RCN Transfer to Production Report.xlsx", "Issued to Production Section", 5)
# The silo check (QC-2): one row per sample from a silo, after sizing. Its visible tab; the hidden Sheet1 is kernels.
WM = ("24. Wholes Manual Calibration.xlsx", "Sheet2", 3, PRODUCTION)
# The trucks that take a by-product away (9 Dec 2026, user: ranges for the truck form, from the updated production files):
# waste (calibration dust, cooking waste water, shell dust…) and shell. Their loads differ a lot (a shell truck carries
# ~15-35 t, a waste truck ~2-10 t), so each register keeps its own ranges.
WD = ("14. Waste Management Dispatch Tracker.xlsx", "Waste management Tracker", 5, UPDATED_PRODUCTION)
SD = ("15. Shell Dispatch Tracker.xlsx", "Shell Sales", 7, UPDATED_PRODUCTION)
# The Borma and what follows it (11 Dec 2026, user: ranges for the Borma, peeling and grading forms "like the previous steps").
BT = ("18. Borma Loss Tally Sheet.xlsx", "Borma Loss Tally Sheet", 2, UPDATED_PRODUCTION)
BR = ("20. Borma Machine Monitoring report.xlsx", "Online", 2, UPDATED_PRODUCTION)
BQ = ("14. Final Borma Output Analysis Report.xlsx", "Sheet1", 3, UPDATED_PRODUCTION)
# A column a day, not a row: see day_row().
HC = ("Daily production report.xlsx", "11. High Care Process", 0, PRODUCTION)
# An .xlsb, read with pyxlsb. MP: a row a day, its grades. MW: a row a worker, a column a day.
MP = ("Manual Peeling Individual peformance.xlsb", "Online Sheet", 3, PRODUCTION)
MW = ("Manual Peeling Individual peformance.xlsb", "Database", 9, PRODUCTION)
# Sheets that end in a grand-total row (no S.No, every column summed): only rows with a serial number are readings.
NUMBERED = {PT, IP, WD, SD, BT, BR}

SHORT = {TR: "Truck Reception", WR: "Warehouse Receiving", DB: "Drying Batch", AL: "Warehouse activity Ledger",
         DI: "Bouaké offloading (DISCHARGEMENT)", CH: "Bouaké dispatch (CHARGEMENT)", YK: "Yakro receiving",
         PT: "Production RCN Receipts Tally Sheet", PQ: "Production Input RCN Quality report", WM: "Production silo check (Wholes Manual Calibration)", IP: "Factory Warehouse transfer to production",
         WD: "Waste Management Dispatch Tracker", SD: "Shell Dispatch Tracker",
         BT: "Borma Loss Tally Sheet", BR: "Borma Machine Monitoring report", BQ: "Final Borma Output Analysis Report",
         HC: "Daily production report (High Care Process)", MP: "Manual Peeling workbook (Online Sheet)", MW: "Manual Peeling workbook (Database)"}


def col(sheet, column, zero_blank=False, kind=None):
    """One column of a sheet: `column` is 1-based; `kind` keeps only activity-ledger rows of that activity type.
    A `kind` starting with "^" must start the type: "Staking" (stacking) is also inside "Destaking"."""
    return {"sheet": sheet, "column": column, "zero_blank": zero_blank, "kind": kind}


def ratio(sheet, top, bottom, less=None):
    """100 x one column over another, worked out here: the sheet's own % cell also reads 100 % until `top` is filled."""
    def read():
        for r in rows_of(sheet):
            a, b = num(r[top - 1]), num(r[bottom - 1])
            if num(r[0]) is not None and a and b and (less is None or num(r[less - 1])):
                yield a / b * 100
    return {"sheet": sheet, "read": read}


def day_row(*rows, of=None):
    """Rows of the High Care sheet, one column a day. `of`: as a % of that row, on the days that have it."""
    def read():
        sheet = rows_of(HC)
        for row in rows:
            for j in range(1, 12):  # the 11 days filled, 28 Jul to 10 Aug 2026; the next columns are empty formulas
                v, whole = num(sheet[row - 1][j]), num(sheet[of - 1][j]) if of else None
                if v and (of is None or whole):
                    yield v / whole * 100 if of else v
    return {"sheet": HC, "read": read}


def worker_days():
    """Every worker's kg on every day they came."""
    def read():
        for r in rows_of(MW):
            if str(r[9] or "").strip():
                yield from (v for v in r[11:] if isinstance(v, float) and v > 0)
    return {"sheet": MW, "read": read}


# Each measure: its key in the contract, what people call it, its unit, and every column that records it.
# zero_blank=True where a 0 is "not recorded" (a weight, a reading); False where 0 is a real count (no damp bags).
MEASURES = [
    # Readings of a truck's or lot's sample (Quality, reception from a Unit warehouse, dispatch, transfer lot)
    ("moisture", "Moisture", "%", [col(TR, 22, True), col(WR, 62, True), col(WR, 81, True), col(DI, 46, True), col(DI, 62, True), col(CH, 36, True), col(YK, 31, True), col(YK, 32, True)]),
    ("nutCount", "Nut count", "nuts per kg", [col(TR, 23, True), col(WR, 63, True), col(WR, 82, True), col(DI, 47, True), col(DI, 63, True), col(CH, 37, True), col(YK, 33, True)]),
    ("kor", "KOR", "lbs", [col(TR, 24, True), col(WR, 56, True), col(WR, 74, True), col(DI, 41, True), col(DI, 57, True), col(CH, 31, True), col(YK, 29, True), col(YK, 30, True)]),
    # The cut test: grams of each part of a 1,000 g sample
    ("goodKernelG", "Good kernel", "g", [col(WR, 52, True), col(WR, 70, True), col(DI, 37, True), col(DI, 53, True), col(CH, 27, True), col(DB, 35, True)]),
    ("immatureG", "Immature", "g", [col(WR, 53), col(WR, 71), col(DI, 38), col(DI, 54), col(CH, 28), col(DB, 36)]),
    ("spottedG", "Spotted", "g", [col(WR, 54), col(WR, 72), col(DI, 39), col(DI, 55), col(CH, 29), col(DB, 37)]),
    ("rejectionG", "Rejection", "g", [col(WR, 48), col(WR, 65), col(DI, 33), col(DI, 49), col(CH, 23), col(DB, 34)]),
    ("voidG", "Void", "g", [col(WR, 49), col(WR, 67), col(DI, 34), col(DI, 50), col(CH, 24), col(DB, 39)]),
    ("oilG", "Oil", "g", [col(WR, 50), col(WR, 68), col(DI, 35), col(DI, 51), col(CH, 25), col(DB, 33)]),
    ("shellG", "Shell", "g", [col(WR, 64, True), col(WR, 83, True), col(DI, 48, True), col(DI, 64, True), col(CH, 38, True), col(DB, 38, True)]),
    # Weights and bags of a truck
    ("truckLoadKg", "Truck load (gross weight)", "kg", [col(TR, 13, True), col(WR, 39, True), col(DI, 25, True), col(YK, 25, True)]),
    ("tareKg", "Empty truck (tare)", "kg", [col(YK, 24, True)]),
    # Only Yakro weighs whole trucks, and only the Unit warehouse's semi-trailers (186, loaded 48–74 t): a supplier's lighter
    # truck would fall outside that. So the loaded truck's range is the sum of its two measured parts (see SUMS).
    ("loadedTruckKg", "Loaded truck at the weighbridge", "kg", [col(YK, 23, True)]),
    ("truckBags", "Bags on a truck", "bags", [col(TR, 12, True), col(WR, 38, True), col(DI, 20, True), col(YK, 17, True), col(YK, 18, True)]),
    ("goodBags", "Good bags", "bags", [col(TR, 15, True), col(WR, 29, True), col(DI, 16, True)]),
    ("dampBags", "Damp bags", "bags", [col(TR, 16), col(WR, 30), col(DI, 17)]),
    ("tornBags", "Torn bags", "bags", [col(TR, 17), col(WR, 31), col(DI, 18)]),
    ("reconditionedBags", "Reconditioned bags", "bags", [col(WR, 26, True), col(YK, 14, True)]),
    ("refractionKg", "Refraction", "kg", [col(TR, 18), col(WR, 44), col(DI, 30)]),
    ("priceCfa", "Price", "CFA per kg", [col(TR, 20, True)]),
    ("grnKg", "GRN weight", "kg", [col(WR, 41, True), col(DI, 27, True)]),
    # Moving RCN between warehouses
    ("lineBags", "Bags of one lot on a truck", "bags", [col(CH, 18, True)]),
    ("lineKg", "Weight of one lot on a truck", "kg", [col(CH, 19, True)]),
    ("arrivalDamagedBags", "Damaged bags at arrival", "bags", [col(YK, 12)]),
    ("newJuteBags", "New jute bags used", "bags", [col(YK, 13, True)]),
    # Drying
    ("dryingKg", "Weight issued to / back from drying", "kg", [col(DB, 21, True), col(DB, 26, True)]),
    ("dryingBags", "Bags issued to / back from drying", "bags", [col(DB, 46, True), col(DB, 47, True)]),
    ("moistureBeforeDrying", "Moisture before drying", "%", [col(DB, 27, True)]),
    ("moistureAfterDrying", "Moisture after drying", "%", [col(DB, 30, True)]),
    # Warehouse activities
    ("rebaggedBags", "Re-bagging", "bags", [col(AL, 5, True, "RECOND")]),
    ("destackedBags", "Destacking", "bags", [col(AL, 5, True, "DESTA")]),
    # Bags stacked within the same Bin (3 Dec 2026, user): the ledger's "Staking" rows.
    ("stackedBags", "Stacking", "bags", [col(AL, 5, True, "^STAK")]),
    # Production intake: a load's sample at the factory, after the warehouse stored (and maybe dried) it — its own readings,
    # so the warehouse's ranges stay what the warehouse sheets say.
    ("intakeMoisture", "Moisture of a load at production", "%", [col(PQ, 10, True)]),
    ("intakeNutCount", "Nut count of a load at production", "nuts per kg", [col(PQ, 9, True)]),
    ("intakeGkG", "Good kernel (production sample)", "g", [col(PQ, 12, True)]),
    ("intakeSpotG", "Spotted (production sample)", "g", [col(PQ, 13)]),
    ("intakeImmatureG", "Immature (production sample)", "g", [col(PQ, 14)]),
    ("intakeOilG", "Oil (production sample)", "g", [col(PQ, 15)]),
    ("intakeRejectionG", "Rejection (production sample)", "g", [col(PQ, 16)]),
    ("intakeVoidsG", "Voids (production sample)", "g", [col(PQ, 17)]),
    ("intakeShellG", "Shell (production sample)", "g", [col(PQ, 18, True)]),
    ("intakeFruitWasteG", "Fruit waste (production sample)", "g", [col(PQ, 19)]),
    # Production intake: the scale
    ("palletGrossKg", "Gross weight of a pallet", "kg", [col(PT, 9, True)]),
    ("palletBags", "Bags on a pallet", "bags", [col(PT, 10, True)]),
    ("emptyPalletKg", "One weighing of empty pallets", "kg", [col(PT, 12, True)]),
    # No dust or voids range: the sheet has them for 24 loads only (BTM 109–130), too few to say what is usual.
    # The rest of the warehouse's issue (4 Dec 2026, user: the warehouse side of the transfer-to-production report). Its
    # own sample readings, not production's: they differ on all 104 BTMs both sheets have.
    ("issueGrossKg", "Gross issued with the jute bags (one load)", "kg", [col(IP, 27, True)]),
    ("issueBags", "Bags issued to production (one load)", "bags", [col(IP, 20, True)]),
    ("issueBagsInStock", "Bags in the bin after drying", "bags", [col(IP, 19, True)]),
    ("issueAvgBagKg", "Average empty jute bag weight", "kg", [col(IP, 21, True)]),
    ("issuePallets", "Pallets issued with a load", "pallets", [col(IP, 23, True)]),
    ("issueAvgPalletKg", "Average pallet weight", "kg", [col(IP, 24, True)]),
    ("issueNutCount", "Nut count at issue", "nuts per kg", [col(IP, 9, True)]),
    ("issueGkG", "Good kernel at issue", "g", [col(IP, 10, True)]),
    ("issueMoisture", "Moisture at issue", "%", [col(IP, 11, True)]),
    ("issueImmatureG", "Immature at issue", "g", [col(IP, 12)]),
    ("issueSpotG", "Spotted at issue", "g", [col(IP, 13)]),
    ("issueRejectionG", "Rejection at issue", "g", [col(IP, 14)]),
    ("issueOilG", "Oil at issue", "g", [col(IP, 15)]),
    ("issueVoidsG", "Voids at issue", "g", [col(IP, 16)]),
    ("issueShellG", "Shell at issue", "g", [col(IP, 17, True)]),
    # The silo check (4 Dec 2026, user: validation on the Check a silo form)
    ("siloNutCount", "Nut count of a silo sample", "nuts per kg", [col(WM, 5, True)]),
    ("siloSampleG", "Weight of a silo sample", "g", [col(WM, 6, True)]),
    # A truck taking a by-product away: weighed empty, then loaded. Price (HT) is per truck, as the tracker writes it.
    ("wasteTruckTareKg", "Waste truck empty (tare)", "kg", [col(WD, 7, True)]),
    ("wasteTruckGrossKg", "Waste truck loaded (gross)", "kg", [col(WD, 8, True)]),
    ("wasteTruckNetKg", "Waste truck net", "kg", [col(WD, 9, True)]),
    ("wasteTruckPrice", "Price of a waste truck (HT)", "CFA", [col(WD, 12, True)]),
    ("shellTruckTareKg", "Shell truck empty (tare)", "kg", [col(SD, 7, True)]),
    ("shellTruckGrossKg", "Shell truck loaded (gross)", "kg", [col(SD, 8, True)]),
    ("shellTruckNetKg", "Shell truck net", "kg", [col(SD, 9, True)]),
    # The Borma (11 Dec 2026): a trolley of kernels, weighed before and after the oven
    ("bormaTrolleyKg", "Empty Borma trolley", "kg", [col(BT, 10, True), col(BT, 13, True)]),
    ("bormaGrossKg", "Trolley of kernels before the Borma (gross)", "kg", [col(BT, 11, True)]),
    ("bormaAfterGrossKg", "Trolley of kernels after the Borma (gross)", "kg", [col(BT, 14, True)]),
    ("bormaLossPct", "Loss of a trolley in the Borma", "%", [ratio(BT, 16, 12, less=14)]),
    ("bormaTrolleyNo", "Borma trolley number", "", [col(BT, 9, True)]),
    # An oven run. Its four cycles share one range: a cycle has only 1 to 3 different settings of its own.
    ("bormaPressureBar", "Borma set pressure", "bar", [col(BR, 12, True)]),
    ("bormaCycleTemp", "Temperature of a Borma cycle", "°C", [col(BR, c, True) for c in (13, 15, 17, 19)]),
    ("bormaCycleHours", "Time of a Borma cycle", "h", [col(BR, c) for c in (14, 16, 18, 20)]),
    ("bormaRunHours", "Running hours of a Borma", "h", [col(BR, 11, True)]),
    # QC-8: the 1,000 g after the Borma, before and after it is peeled
    ("qc8NutCount", "Nut count after the Borma", "", [col(BQ, 9, True)]),
    ("qc8Moisture", "Moisture after the Borma", "%", [col(BQ, 10, True)]),
    *[(f"qc8Before{k}G", f"{n} before peeling (QC-8)", "g", [col(BQ, c)]) for k, n, c in (
        ("Wholes", "Wholes", 11), ("Broken", "Broken", 12), ("Butts", "Butts", 13), ("Spotted", "Spotted", 14), ("Backcut", "Backcut", 15),
        ("Edgecut", "Edgecut", 16), ("Rejection", "Rejection", 17), ("Oil", "Oil / adhering matter", 18), ("Shell", "Shell", 19), ("Infestation", "Infestation", 20))],
    *[(f"qc8{k}G", f"{n} after peeling (QC-8)", "g", [col(BQ, c)]) for k, n, c in (
        ("GoodKernels", "Good kernels", 21), ("Pieces", "Pieces", 22), ("Butts", "Butts", 23), ("EdgeCut", "Edge cut", 24), ("Spotted", "Spotted", 25),
        ("Scorched", "Scorched", 26), ("Puk3", "PUK3", 27), ("Shrivelled", "Shrivelled", 28), ("Blemish", "Blemish", 29), ("Dessert", "Dessert / NW", 30),
        ("Oil", "Oil", 31), ("Dirty", "Dirty", 32), ("MechanicalDamage", "Mechanical damage", 33), ("Rejection", "Rejection", 34), ("Husk", "Husk", 35))],
    # A day of machine peeling and colour sorting. The sheet has only 10 full days: a part or a grade has too few of its own,
    # so all of them share one range.
    ("machinePeelingInputKg", "Machine peeling input of a day", "kg", [day_row(3)]),
    ("machinePeeledPartKg", "One part out of the peeler in a day", "kg", [day_row(5, 6, 7, 8, 9)]),
    ("machineHuskPct", "Husk of a day's machine peeling", "%", [day_row(9, of=3)]),
    ("gradedKg", "One grade off the colour sorter in a day", "kg", [day_row(*range(14, 24), *range(25, 33), 34, 35, *range(37, 42), *range(43, 50), 51, 52, 53)]),
    # A day of manual peeling. A grade with 20 days or more has its own range, the others share one.
    ("manualWorkerKg", "Kg one worker peels in a day", "kg", [worker_days()]),
    ("manualAvgPerHead", "Kg per head of a manual peeling day", "kg", [col(MP, 30, True)]),
    *[(f"manual{k}Kg", f"{n} of a manual peeling day", "kg", [col(MP, c, True)]) for k, n, c in (
        ("Cw", "CW", 5), ("Dw", "DW", 8), ("Puk2", "PUK2", 10), ("Puk3", "PUK3", 11), ("Ss", "SS", 12), ("Lp", "LP", 13), ("Ow", "OW", 15), ("Sb", "SB", 18))],
    ("manualGradeKg", "Any other grade of a manual peeling day", "kg", [col(MP, c, True) for c in (4, 6, 7, 21, 22, 23, 26)]),
]


# More readings than this make a usual range; this many or fewer, an early one.
FEW = 50

# A measure whose range is the sum of two others' (min + min, max + max), its own readings kept only for the table.
SUMS = {"loadedTruckKg": ("tareKg", "truckLoadKg")}


def num(v):
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip().replace(" ", "").replace(" ", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def pct(xs, p):
    k = (len(xs) - 1) * p / 100
    f = math.floor(k)
    c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def nice_step(x):
    """1, 2 or 5 × a power of ten, the smallest at least x."""
    if x <= 0:
        return 1
    e = 10 ** math.floor(math.log10(x))
    for m in (1, 2, 5, 10):
        if m * e >= x - 1e-9:
            return m * e
    return 10 * e


_cache = {}


def rows_of(sheet):
    if sheet not in _cache:
        file, name, header, *folder = sheet
        if file.endswith(".xlsb"):
            from pyxlsb import open_workbook
            with open_workbook(str(folder[0] / file)) as wb, wb.get_sheet(name) as ws:
                _cache[sheet] = [[c.v for c in r] for r in ws.rows()][header:]
            return _cache[sheet]
        wb = openpyxl.load_workbook((folder[0] if folder else SHEETS) / file, read_only=True, data_only=True)
        _cache[sheet] = list(wb[name].iter_rows(values_only=True))[header:]
    return _cache[sheet]


def values(spec):
    if "read" in spec:
        return list(spec["read"]())
    out = []
    for r in rows_of(spec["sheet"]):
        kind, activity = spec["kind"], str(r[1] if len(r) > 1 else "").strip().upper()
        if kind and not (activity.startswith(kind[1:]) if kind.startswith("^") else kind in activity):
            continue
        if spec["sheet"] in NUMBERED and num(r[0]) is None:
            continue
        v = num(r[spec["column"] - 1]) if spec["column"] - 1 < len(r) else None
        if v is None or (spec["zero_blank"] and v == 0) or v < 0:
            continue
        out.append(v)
    return out


def derive(cols):
    xs = sorted(v for c in cols for v in values(c))
    p1, p99 = pct(xs, 1), pct(xs, 99)
    span = max(p99 - p1, 1e-9)
    step = nice_step(span / 10)
    lo = max(0.0, math.floor((p1 - span / 10) / step) * step)
    hi = math.ceil((p99 + span / 10) / step) * step
    return {"min": round(lo, 6), "max": round(hi, 6), "n": len(xs), "p1": round(p1, 2), "p99": round(p99, 2),
            "lowest": round(xs[0], 2), "highest": round(xs[-1], 2), "outside": sum(1 for v in xs if v < lo or v > hi)}


def fmt(x):
    return f"{x:,.0f}" if float(x).is_integer() else f"{x:,.2f}".rstrip("0").rstrip(".")


def main():
    results = []
    for key, name, unit, cols in MEASURES:
        r = derive(cols)
        sources = sorted({SHORT[c["sheet"]] for c in cols})
        results.append((key, name, unit, r, sources))
    by_key = {k: r for k, _, _, r, _ in results}
    for key, (a, b) in SUMS.items():
        r = by_key[key]
        r["min"], r["max"] = by_key[a]["min"] + by_key[b]["min"], by_key[a]["max"] + by_key[b]["max"]
        r["sum_of"] = (a, b)

    ts = ['/**',
          ' * GENERATED by tools/derive-field-ranges.py from the client\'s 2026 workbooks: do not edit by hand. Re-run the script',
          ' * when the workbooks change. The usual range of each typed number: the middle 98 % of real readings (1st to',
          ' * 99th percentile), widened by 10 % of that spread and rounded outward to a round step. A value outside only warns',
          ' * (domain/fieldRules.ts usual ranges); the table with where each comes from is docs/FIELD_RANGES.md.',
          ' */',
          'export interface UsualRange {',
          '  min: number;',
          '  max: number;',
          '  unit: string;',
          '  /** How many real readings it was derived from. */',
          '  n: number;',
          '}',
          '',
          'export const USUAL_RANGES = {']
    usual, early = [x for x in results if x[3]["n"] > FEW], [x for x in results if x[3]["n"] <= FEW]

    def ts_line(key, name, unit, r):
        ts.append(f'  /** {name}: {r["n"]:,} readings, 1st–99th percentile {fmt(r["p1"])}–{fmt(r["p99"])}{" " + unit if unit else ""}. */')
        ts.append(f'  {key}: {{ min: {r["min"]:g}, max: {r["max"]:g}, unit: "{unit}", n: {r["n"]} }},')
    for key, name, unit, r, _ in usual:
        ts_line(key, name, unit, r)
    ts += ['} as const satisfies Record<string, UsualRange>;', '',
           '/**',
           f' * The same rule on measures with {FEW} readings or fewer so far: a first idea of what is usual, not a settled range. They warn',
           ' * like the others. Re-run the script when the client\'s files have more days; a measure moves up once it has enough.',
           ' */',
           'export const EARLY_RANGES = {']
    for key, name, unit, r, _ in early:
        ts_line(key, name, unit, r)
    ts += ['} as const satisfies Record<string, UsualRange>;', '', 'export type UsualRangeKey = keyof typeof USUAL_RANGES;', '']

    md = ['# Usual ranges of the warehouse and production numbers',
          '',
          '_Generated by `tools/derive-field-ranges.py` from the client\'s 2026 workbooks. Do not edit by hand._',
          '',
          'Each range is derived the same way: every real reading of the measure, from every sheet that records it; the middle 98 %',
          '(1st to 99th percentile); widened by 10 % of that spread; rounded outward to a round step. A value outside the range',
          'shows a warning on the form ("outside the usual range"). It still saves: only an impossible value (not a number,',
          'moisture over 100 %, more than its sample) is refused.',
          '',
          '| Measure | Usual range | Real readings | Middle 98 % | Lowest – highest seen | Outside the range | From |',
          '|---|---|---|---|---|---|---|']

    def md_line(key, name, unit, r, sources):
        how = f' (= {r["sum_of"][0]} + {r["sum_of"][1]})' if "sum_of" in r else ""
        md.append(f'| {name} (`{key}`) | **{fmt(r["min"])} – {fmt(r["max"])}{" " + unit if unit else ""}**{how} | {r["n"]:,} | {fmt(r["p1"])} – {fmt(r["p99"])} | '
                  f'{fmt(r["lowest"])} – {fmt(r["highest"])} | {"-" if "sum_of" in r else r["outside"]} | {", ".join(sources)} |')

    for row in usual:
        md_line(*row)
    md += ['', '## From few days so far', '',
           f'The same rule, on {FEW} readings or fewer: a first idea, not a settled range. Run the script again when the files have more days.', '',
           *md[md.index(next(x for x in md if x.startswith("| Measure"))):][:2]]
    for row in early:
        md_line(*row)
    md.append('')

    new_ts, new_md = "\n".join(ts), "\n".join(md)
    if "--check" in sys.argv:
        stale = [p for p, text in ((OUT_TS, new_ts), (OUT_MD, new_md)) if not p.exists() or p.read_text(encoding="utf-8") != text]
        if stale:
            sys.exit(f"stale: {', '.join(str(p) for p in stale)} — run python tools/derive-field-ranges.py")
        print("field ranges up to date")
        return
    OUT_TS.write_text(new_ts, encoding="utf-8", newline="\n")
    OUT_MD.write_text(new_md, encoding="utf-8", newline="\n")
    print(new_md)


if __name__ == "__main__":
    main()
