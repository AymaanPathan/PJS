# Uploading real workbooks — what goes where, and why

## The ANAGROCI workbook (what Upload and Export use now)

There is **one file format**, in plain words — not the client's Excel layouts, and not database
names. Export downloads it; Upload takes the same file back. It is one `.xlsx` with one sheet for each
kind of record, and every column header is ordinary words ("Arrival Date", "Price (CFA/kg)"). It
opens on **Truck Reception**. The headers follow the client's own sheets in
`docs/Procurement/new sheets/`, minus their pivot-table leftovers and duplicate columns.

**It differs only by section.** Which warehouse you are in decides which sheets the file carries and
whose rows it holds:

| Sheet | Unit | Central | What it is |
|---|---|---|---|
| **Truck Reception** | ✓ | ✓ | One row per truck: dates, supplier, truck, fiche, quality (moisture, nut count, KOR), weights, bags, price, lot, bin |
| **Warehouse Receiving** | ✓ | ✓ | Per lot: bins, bags by type, weights, GRN, and the lab results in full — Bouaké's **Sample** and **Final** panels, or Yakro's (which add Murli) |
| **Drying** | ✓ | ✓ | Drying batches |
| **Stock Transfers** | ✓ | ✓ | Bouaké → Yakro transfers |
| **Activity Ledger** | ✓ | ✓ | The warehouse activity log |
| **Suppliers** | ✓ | ✓ | Supplier code and name |
| **Drying & Sorting**, **Dispatch**, **Jute Bags** | ✓ | | Unit only |
| **Issued to Production** | | ✓ | Central only |

**What it asks for, and what it doesn't.** Only what people provide. It leaves out the app's own
columns (where a row came from, timestamps, internal numbers), anything the app works out (a
receipt's status, a jute running balance, weight and bag differences, loss %), and the warehouse a row
belongs to — the section already decides that, and a new row gets this warehouse. Where the database
holds a hand-typed value only as text (a date written "13-01-2026"), it appears in an extra
"… (as written)" column so it isn't hidden. Bins, origins and warehouses are managed in the app, not
in the file (a new origin town typed on Truck Reception is simply added).

**The rules** (the same in both directions):
- **Leave the first column empty to add a row** (Receipt ID / Row ID); the app assigns it, and the next
  "No" where a sheet has one. A known id updates that row. An id that doesn't exist is an error, never
  a quiet create.
- **Nothing is ever deleted.** A row missing from the file stays in the database — so a date-filtered
  export is safe to upload.
- **Only cells that differ are written.** Exporting and uploading a file unchanged writes nothing — no
  row, no audit entry, no `updatedAt`. That is also why a record that already breaks a rule (a rejected
  truck with no reason) isn't re-judged by an upload that doesn't touch it. A column you delete from
  the file leaves that field alone; it never blanks it.
- **Nothing is guessed.** Dates must be `YYYY-MM-DD`, numbers use a decimal point; a value that doesn't
  fit is reported with its sheet, row and the column's own header. Sheet and column names are matched
  ignoring case and spacing; a sheet or column we don't use is ignored, with a notice.
- **Preview first, then apply.** Upload shows new / changed / unchanged per sheet and every problem.
  **Apply** re-checks against the database and writes in ONE transaction: any problem writes nothing.
- **Truck Reception goes through the app's own stage code**, so the lot-uniqueness, lot-before-bin and
  "a failed quality check needs a reason" rules apply, each change is audited (`via = import`), and
  there is one timeline entry per receipt. Changing a receipt's supplier, supplier code, truck no or
  arrival date also updates the matching step, so the two never disagree. Quality Result is typed as
  Pass or Fail.
- **Scope.** A Warehouse Incharge works on their own warehouse; an admin picks one. A row must belong to
  that warehouse — before and after the change. Rows with no warehouse set aren't in a section's file.

## The production workbook (Production runs → Upload / Export)

The same idea for **Production Phases 1 to 5**: the same dialog, the same preview → apply.

**The floor's own files, as they are (10 Dec 2026).** Upload takes our download, or the client's own Excel files
(19, 2, 24, 6, 17, 7, 23, 25, 13, 11, …), several at once. Each sheet is recognised by its **headings**, not its
name ("Sheet1" is five of their files, "Online" three), wherever the headings sit (row 1, 2 or 3, under a title, a
total or file 24's band of sizes): `domain/productionWorkbook/recognise.ts`. Pivot tables, chart data and print forms
are ignored with a note. The reports the app works out (1. RCN Receipts, 3. RCN Stock, 4. Calibration Process,
5. Silos Stock) are recognised and answered "not needed". File 6 is worked out from the cooker log (17): a Lot starts
there, and file 6 adds nothing to a Lot that has cooker loads.

**Rows wait; they are not errors.** The floor's files hold every row since April, so most rows are for something the
app doesn't have yet: a source bin the warehouse hasn't sent to production, a load (BTM) or a Lot not made yet. Such a
row **waits**: counted in a Waiting column, named in a note ("BIN-015 (not sent to production yet)", "Lot ANG26E01"),
and the rest of the file still goes in. Upload the same file again later and it is taken then; what already went in
is recognised and not added twice.

**A production upload never starts a run.** The warehouse sends its bins (Send RCN to production); a tally-sheet row
for a bin no run has waits for it.

**Who uploads.** Only **Admin** and the **Production Incharge** upload this workbook (Nov 2026), every tab, the RCN
ones included. Nothing an upload brings waits for an approval: its quality checks are saved approved, and the loads it
finishes (weighed, moisture OK) are accepted by production, so the same file can go on to cook from them. The Warehouse
Incharge records loads on screen; the Factory Manager can download the file but not upload it; a QFS Officer keeps
entering checks on screen.

**The upload log.** Every applied upload is logged: who uploaded it, when, the file's name, and the rows it added and
changed per tab (a preview logs nothing). Production runs → **Upload log** shows it to Admin, the Production Incharge
and the Factory Manager.

**The tabs follow the floor, step by step** (Nov 2026): numbered in the order the work happens, one colour per stage
on the tab strip, and nothing else. There's no Read me tab and nothing is marked "New". Each tab uses the client's own
words for its name and columns, with the columns in their file's order; the app's columns (IDs, Result, Approval, a
truck's gate fields) come after them. Hover a header for how to fill it in. Tabs from an older download (`1. RCN
Tally Sheet`, `2. RCN Receipts`, `19. RCN Receipts Tally Sheet`, `New · Cooling`, `Moisture Checks`, …) still upload
under their old names; the old `Trucks` and
`Sorter Before/After` tabs are ignored with a note saying where their rows go now.

| Stage | Tab | Client file | One row is | What a new row does |
|---|---|---|---|---|
| Intake | **1. RCN Receipts** | 19. RCN Receipts Tally Sheet (Online) | one pallet on the scale, with none of the app's IDs | see below |
| Intake | **2. RCN Receipts summary** | 1. RCN Receipts | a load from one bin | only needed for a load that arrived and isn't weighed yet; a BTM + bin already saved is that load. Its kg are worked out from the tally sheet |
| Intake | **3. Input RCN Quality** | 2. Input RCN Quality report | one moisture check, naming its load by BTM NO (+ Lot No, which in this file is the source bin; its BIN No is the production bin) | approved as it is saved (Result OK, or Hold then a re-check row) |
| Calibration | **4. Wholes Manual Calibration** | 24. Wholes Manual Calibration (Sheet2) | one QC-2 sample | approved as it is saved. Sampling Point is the silo (`A++` … `D`, `DE`) or `Received RCN`; Result `OK` or `Fail`. The client's file names no run: the run is the one its BIN NO is in |
| Calibration | **5. Silo Moves** | — | kg moved by hand after a failed check | recorded; the silos' total doesn't change |
| Cooking | **6. Cooking Process** | 6. Cooking Process Report | a Lot's kg per size, and its Adjusted Quantity | a new Lot No makes the Lot; takes the kg out of the silos' total (never more than they hold). When the Lot also has cooker loads (tab 7), its kg per size are those loads added up, and any difference from this tab is shown on the Lot. The adjusted quantity leaves the silos but isn't left to shell |
| Cooking | **7. Cooking Cycles Monitoring** | 17. Cooking Cycles Monitoring report (Online) | a cooker load | recorded on the Lot; Cooker No, Size, Silo Name (the cooling silo the load went into: one of A++, A+, A1, A2, AB, B1, B2, B3, BC, C1, C2, C3, D, DE), Gate No (1, 2 or 3) and Quantity are required. The loads, added up per size, are the Lot's kg; each takes its kg out of the silos |
| Cooking | **8. Cooling** | — | when a Lot's cooking finished (Date In, Time In) | starts the 24 h clock. The Lot's cooling silos come from its cooker loads; Cooling Silo may be left blank. A file with this tab keeps its own time; without it, a past day's Lot from file 17 is finished at its last load's Stop |
| Cooking | **9. Cooling Checks** | — | a QC-4 | Result `OK` or `Wait`; shelling opens on OK |
| Shelling | **10. Shelling Process** | 7. Shelling process Report | a day's outputs | the app works out good and final kernels, shell dust, shell and every % |
| Shelling | **11. Shelling Line wise Data** | 23. Shelling Line wise Processing Data | a line's run, with its uncut re-run and breakdown | recorded on a Lot past QC-4; durations, Uncut % and Cutting Hrs worked out |
| Shelling | **12. Shelling Machine Frequency**, **13. Shelling Machine Quality** | 21, 13 | one row of each sheet | recorded on a Lot past QC-4 |
| Shelling | **14. Shell Waste Sample** | 11. Shell Waste Sample Report | a QC-6 sample | recorded on a Lot past QC-4 |
| Colour sorting | **15. Shelled Kernels Quality** | 12. Shelled Kernels Quality Report | a QC-7 sample; Sampling Point `Before CS` or `After CS` | recorded on a shelled Lot; an After CS row's Result is `OK` or `No`. Borma rows wait for Borma |
| Borma | **19. Borma Loss Tally** | 18. Borma Loss Tally Sheet | a trolley, before and after the Borma | nets, Loss and Loss % worked out |
| Borma | **20. Borma Machine Monitoring** | 20. Borma Machine Monitoring report | an oven run and its four cycles | running hours worked out; the cycles may be blank |
| Borma | **21. Final Output Analysis** | 14. Final Borma Output Analysis Report | a QC-8 sample, before and after peeling | `Butts` is before peeling, `Butts (g)` after, as in the client's file; every % worked out |
| By-products | **16. Boiler Consumption** | 21. Boiler Consumption | a day's shell burned | takes the kg out of the shell silo |
| By-products | **17. Waste Management Dispatch** | 15. Waste Management Dispatch Tracker | a waste truck; Category `Calibration Dust`, `Cooking Waste Water`, `Shell Dust` or `Black Rejection` | filled in as the truck moves; both weights and the Vendor close it and take its net out of that store (cooking waste water has no store: no client file says how much is made, so its trucks are only recorded). Factory, toilet and pouch waste aren't production by-products and are refused |
| By-products | **18. Shell Dispatch Tracker** | 16. Shell Dispatch Tracker | a shell truck | as above, from the shell silo |

A blank ID column (Entry ID, Truck ID, …) means "add a new row"; a row identical to a saved one is that record, so the
client's own file can be uploaded without any ID column at all.

**Client columns not in the workbook yet:** Lot No (2), Material, Time and Sample Time (13), Cost Type (15), Gap Time
(23), Adjusted Quantity and BIN No (6), the Error and % columns of 12. Client files with no tab: 3, 4 and 5 (the app
works them out as reports), 8 (worked out from the Borma trolleys), the Daily production report's High Care Process and
Manual Peeling (both typed on the Peeling & grading page).

- **There is no calibration tab.** Intake and Calibration are one stage (agreed with the client, Nov 2026): nobody
  weighs what goes into each of the 9 silos, so a load goes into the silos as one total, net − dust − voids, as
  soon as its final weight is in. An older file's **Calibration Runs** tab is ignored, and the preview says why.
- **There is no cooking check (QC-3) any more** (Nov 2026). Each cooker load goes straight into a cooling silo;
  the cooker log is the record of each cook. An older file's **Cooking Checks (QC-3)** tab is ignored, and the preview says why.
- **The RCN Receipts tab (the tally sheet) takes the floor's own sheet as it is.** Its Online tab can be pasted in (or the
  client's file uploaded: a sheet named `Online` is read as this tab, a one-cell title row above the headers
  is skipped, and so are its empty formula rows and totals row). Every row of one **BTM No from one Source BIN**
  is one load, made when the app doesn't have it yet — so BTM 122, from three bins, is three loads, as the
  client's register has it. The load's date is its first row's. Each row is a pallet (gross, bags, Bin No =
  the factory bin); the **Pallet Weight** cells, on whichever rows they sit, are the empty-pallet weighings;
  **Dust** and **Voids** are added up over the load's rows, as the sheet's own SUMIF does. The sheet's
  formula columns (SL.NO, Week, Month, Pallet No, Bags Weight, Net Weight) are read past. The preview lists
  each load's pallets, bags, gross, net and to-silos kg, to check against the paper form.
- **No production run in the file.** A load finds its run by its source bin, which is in exactly one run. A bin in
  no run (the warehouse hasn't sent it) makes its rows wait; no run is started from the file (10 Dec 2026).
- **The first tab is the only one to fill in for a load.** RCN Receipts is the register the export works
  out from it; the user doesn't type there.
- **The same file uploaded again creates nothing twice.** On the tally sheet, pallets that match a load's
  saved ones are unchanged and different ones are refused; a pallet is corrected on its load's screen, since
  the tally carries no Pallet ID (the IDs only confuse the floor, so only the app shows them). A moisture
  check identical to a saved one is that check.
- **Checks name their load** by RCN Receipt ID, or by BTM No (plus Source Bin when one
  BTM came from several bins). When two loads still share it (the client's register has a repeat), the upload
  asks for the RCN Receipt ID.
- **The tabs run in order, through the screens' own rules.** A check is checked as the moisture form does, a
  pallet as the weighing form does, and so on, so a row may rely on the rows above it: a load made from the
  tally sheet is there for its checks.
- **Saved records aren't rewritten** except where the screens edit them (a pallet, a load's final weight).
  A saved load or check that differs in the file is reported, not changed.
- Status, KOR, pallet no., net weight and "to silos" are shown and worked out; an upload never reads them.
- **Not yet:** loads from before the tally form (April – 19 July 2026, BTM 1001–1055 and 101–108) have no
  pallet rows, only the register's totals, so they can't be uploaded with their kg.

## The warehouse's Transfer to Production Report (RCN to production → Upload transfer report)

The Warehouse Incharge (or an admin) uploads **Factory Warehouse RCN Transfer to Production Report.xlsx** as they
keep it: sheet **Issued to Production Section**, headers on row 5 (found by their words, not by position). Each row
does what the warehouse does on screen, through the same rules:

1. **Sends its Source Bin to production** when the bin isn't in a run yet (one run per bin, started on the row's date).
   The bin is never made from the file:
   - a Source Bin **not in Masters › Bins** is refused ("add it there first"), as in Reception's upload;
   - a bin with **no RCN in the app** (no truck recorded into it) is refused: production can't run on RCN the app never
     received.
2. **Records the load** (BTM + Source Bin + Date).
3. **Saves the load's issue** (RCN, Bin Status, DRY BIN, bags, empty-bag and pallet weights, gross, remarks) with the
   issue form's own rules: a value the form requires that is blank refuses the row. Bag Wt, Pallet Weight and Net are
   kept only where they differ from the sheet's own formula (typed over).
   The gross and net come only from this file: the form on screen asks for neither, as production weighs the load.

- **DRY BIN is production's bin** (files 1–4 call it "BIN No", e.g. ANA-01): kept as text on the issue, never a master.
- **Warnings, saved anyway:** the same BTM on several rows (13 BTMs in the real file, mostly one slip for several bins);
  a bin sent from after a row marked it Closed; more RCN sent than the app has in the bin (drying loss, gross vs net).
- **A row with a problem is skipped; the other rows are saved.** Each row is written on its own, so a refused row
  leaves nothing half-done. The preview lists the skipped rows with the reason.
- **Uploading the same file again adds nothing twice.** A row finds its load by BTM and Source Bin (the second row of
  the same BTM and bin is the second load), as production's tally sheet does. A changed value updates that load's issue.
- **Not read:** the quality columns (KOR-Issued … Shell: QFS checks quality in the app) and production's columns
  (Received By Production, Diff in Issue, Date of Issue to Calibration: production's own weighing gives them). Both are
  listed under Details.
- On the real file (125 rows), with the dev data of 10 Dec 2026: 101 rows go in and 9 bins are sent. 24 rows are
  skipped: BIN-05, BIN-016 and BIN-015 are not in Masters › Bins; BIN-04, BIN-08B and BKE-001-DRY have no RCN in the
  app; and 6 rows leave blank a value the issue form requires (pallets, bin status, bags in stock).

## The cooker log on a run's Cooking page (file 17 in, file 6 out)

14 cookers run at once (~190 loads a day), so the floor keeps **17. Cooking Cycles Monitoring report** as it always
has, and the Production Incharge uploads it on the run's **Cooking** page (**Upload cooker log**). The file is read
as it is: its **Online** sheet, its own column words, its total row under the lines ignored.

- **A Lot the run doesn't have yet is started (step 1)** from the file: on its first line's DATE, from its Bin No
  (every Lot in the file has one bin and one date). Only the run's own Lots are taken: a Lot of another run, a Bin No
  that isn't one of the run's production bins, or a date before the run started is left alone and counted.
- **Each line becomes a cooker load (step 2).** Lines the Lot already has are left out, so the whole file can be
  uploaded again every day and only the new lines go in. A line is saved as the file has it: a blank pressure or a
  Stop equal to Start is a warning, not a refusal. A line with no Lot, size or quantity is refused.
- **Never more than the silos hold:** a Lot whose new loads come to more than the run has left in its silos is
  refused, with both figures. A Lot already marked Cooking finished takes no new loads: press **Undo cooking
  finished** on the Lot first if they belong to it.
- **Cooking finished is marked for past days.** A Lot cooked before the upload day, with every load stopped, is
  marked Cooking finished at its last load's End Time (past midnight counts as the next day). Its 24 h in the cooling
  silos start there. Today's Lots may still be cooking, so they wait for **Cooking finished** on the Lot. No Excel
  has a finish time of its own: it is always the last load's Stop, on screen too.
- The preview lists every Lot of the run in the file with its kg by size (its row of file 6) before anything is saved.

**Download cooking report** writes the run's **6. Cooking Process Report**: one row per Lot, in the client's columns
(Date, Week, Month, BIN No, Lot No, the nine sizes, Adjusted Quantity, Total Qty, No of Bags). Its kg per size are the
Lot's cooker loads added up, worked out at each download. In the client's own files, 91 of the 118 Lots match their
file-6 row to the kg; the other 27 differ by typing slips in file 6 (a size's figure, or a date one day later).

---

Everything below this line documents the **earlier client-workbook importers** (Truck Reception,
CHARGEMENT, Jute Bags movement, …). They are no longer offered in the UI; the code, the `/api/imports/*`
routes and their tests remain because the real data came in through them.

---

# Client-workbook importers (history)

This app can import 11 real workbook shapes directly through the UI — each importer panel lives
embedded on the one page its rows belong to (Reception, Lots & Bins, Drying, Jute ▸ Warehouse
Stock/Transfers, Masters ▸ Suppliers — see each page's own "Import ..." card), or
`POST /api/imports/preview` → `POST /api/imports/:token/commit` if you're calling the API directly.
This document is the map: which file feeds which part of the app, what's deliberately *not*
supported, and the rules the importer enforces so an upload can't silently corrupt real data.

**Only the workbooks under `docs/Procurement/new sheets/` are referenced anywhere in this app.**
The earlier client exports (`Rcn Offloading Details 2026.xlsx`, `Drying Report_Factory
warehouse.xlsx`, `BOUAKE WAREHOUSE JUTE BAGS MOVEMENT REPORT.xlsx`, and everything under the old
`drive-download-.../` folder) have been deleted from the repo entirely — they're superseded by the
6 files below, not a second valid source to keep uploading alongside them.

Every upload is **preview → commit**, never a direct write. Preview parses the file, checks its
shape, and reports findings (possible duplicates, odd rows) without touching the database. Nothing
is written until you explicitly commit that preview.

## The mapping table

| Source file (`docs/Procurement/new sheets/`) | Sheet, header row | Feeds | Dedup key |
|---|---|---|---|
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Truck Reception`, row 1 | `Receipt` + its stage tables (Reception, 986 real rows) | none in the source — a content-key heuristic (vehicle + arrival date + supplier), flagged for review |
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Jute Bags movement`, row 1 | `JuteWarehouseMovement` (Jute ▸ Warehouse Stock, 298 real rows) — no BALANCE column in this export, so `reportedBalance` stays null on every row | none in the source — a content-key heuristic, flagged for review |
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Suppliers`, row 1 | `Supplier` (Masters ▸ Suppliers) — the canonical supplier master, 58 real rows | the sheet's own supplier code |
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Drying Batch`, row 1 | `DryingBatch` (Drying page's primary source, both sites — 138 rows = 57 Bouaké + 81 central) | `(warehouse, sn)` — not `(warehouseSite, sn)`: every central row's `warehouseSite` cell is blank, and Postgres never treats two NULLs as a duplicate |
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Warehouse Receiving`, row 1 | `WarehouseDischarge` (verbatim only — never writes a Lot back onto a receipt, unlike the `DISCHARGEMENT` importer below) — 710 rows = the same 454 Bouaké rows `DISCHARGEMENT` already has, plus 256 genuinely new Yamoussoukro-side rows | the sheet's own (site, Lot No) — the same composite key `DISCHARGEMENT` uses, which is exactly what makes committing both safe |
| `ANAGROCI DATA PROCUREMENT 2026.xlsx` | `Warehouse activity Ledger`, row 1 | `WarehouseActivityLedgerEntry` (its own table, not a receipt stage — this sheet has no site column at all, verified, so it can't be scoped to a warehouse) — 787 rows | `(source, sheetRow)` — a surrogate key; no natural one exists |
| `Suppliers Offloading_Bouake Warehouse Report.xlsx` | `DISCHARGEMENT`, row 4 | `WarehouseDischarge` (new, verbatim) **+ writes the real Lot Number onto the matching Receipt** | the sheet's own Lot No, a real source key — see "The Lot write-back" below |
| `Dispatch RCN from Bouake Warehouse Report.xlsx` | `CHARGEMENT`, row 4 | `WarehouseDispatchLine` (Reception's "dispatched" status flag) — one row per LINE, not per document; 544 real lines, only 424 carry a clean S.No | `(source, sheetRow)` — a surrogate key. Neither the sheet's own S.No. (10 duplicates) nor its voyage number (40 lines lack one) is unique enough on its own |
| `Bouake RCN Receiving at Factory Report.xlsx` | `Bouake Stock Reciving`, row 6 | `JuteWarehouseTransferReceipt` (Jute ▸ Warehouse Transfers, ledger 4) — 415 real rows | the sheet's own SN, a real source key |
| `Bouake RCN Drying Report.xlsx` | `Drying & Sorting Report`, row 2 | `DryingSortingReport` (Drying page's secondary, Bouaké-only detail) — 57 real rows (columns 1-31 only; 32-33 are a stray duplicate-label pair, 36-41 an embedded pivot) | `(source, sheetRow)` — a surrogate key |
| `Factory Warehouse RCN Transfer to Production Report.xlsx` | `Issued to Production Section`, row 5 | `IssuedToProduction`, a BTM-spine production table (125 real rows / ~112 distinct BTMs; `btmNo` is a **soft** reference — some have no matching `BtmIntake`, reported not fabricated) | `(source, sheetRow)` — a surrogate key |

A file's actual name doesn't have to match the examples above exactly — detection reads the sheet
name and header row, not the filename. What has to match is the **shape**: the right sheet name
present, with the right header labels in the right order at the right row. See "The corruption
case" below for why that check exists and isn't just a sheet-name match.

## What's explicitly not supported, and why

- **`Delivery Plan` / `Quality Inspection`** (two more sheets inside `ANAGROCI DATA PROCUREMENT
  2026.xlsx`) — empty templates with no real rows. Documented as such, never imported.
- Anything outside `docs/Procurement/new sheets/` — the earlier client exports this app used to
  read have been deleted from the repo (see the note at the top of this document). If the client
  sends a workbook under some other name, check its actual sheet/header shape against the mapping
  table above rather than assuming it's a new source.

## The corruption case that shapes this whole design

While building this, checking a real early client export directly (not just by name) turned up a
real problem: a file had a sheet also named `Bouake Stock Reciving` — but with **32 columns instead
of 34**, missing `DRY/UNDRY` and `Transfer -Bouake`. If detection matched on sheet name alone, this
file would be accepted as a warehouse-transfer upload, and every field read from column 15 onward
would silently come from the *wrong* column — not a parse error, a fully-populated-looking row with
every field quietly wrong.

Because of this, **no importer here ever matches on sheet name alone.** Every one of the 11 shapes
also verifies the exact header-row label list — trimmed, in order — at the sheet's expected header
row, on both auto-detection and a manual shape override. A mismatch is a hard rejection, shown as
expected-vs-actual header text, never a best-effort guess. See
`backend/src/domain/imports/headerCheck.ts` and `backend/tests/imports.test.ts` (which reproduces
this exact shape synthetically, in memory, now that the original corrupt file is gone) for the
enforcement and the regression test.

**One consolidated workbook, `ANAGROCI DATA PROCUREMENT 2026.xlsx`, legitimately matches SIX
different importers** (`Truck Reception`, `Jute Bags movement`, `Suppliers`, `Drying Batch`,
`Warehouse Receiving`, `Warehouse activity Ledger` all live in it as separate sheets) —
`detectImporter`'s auto-detection tries every known shape and reports however many genuinely match;
a file matching more than one importer is not a bug to fix, it's what a single client export
containing several real sheets looks like. This is also exactly why every import panel in the UI
pins an explicit `importerId` rather than relying on auto-detection for this file: dropping it on
Reception imports `Truck Reception`, dropping the same file on Drying imports `Drying Batch`, no
sheet picker needed. See `backend/tests/importerRegistry.test.ts`, which asserts this multi-match
count directly rather than assuming every file resolves to exactly one importer.

**A second, narrower variant of the same problem showed up in `DISCHARGEMENT`.** That sheet has two
quality-reading panels side by side — the same 16 column labels, twice (`"BROWNS/Rejection (gm)"`,
`"KOR"`, `"Moisture"`, …), distinguished only by a banner one row above each block (`"…(Sampling
Report)"` vs `"…(Final Offloading Report)"`). The header-row check alone can't tell them apart: if
the two blocks were ever swapped, the header row would still fingerprint as a perfect match while
every quality reading was filed under the wrong sampling pass. So the importer framework grew a
second, optional check — `expectedAnchors` — that pins specific cells *outside* the header row for
shapes where the header alone is ambiguous. `warehouseDischargesImporter` is the one importer that
uses it today; every other importer passes none and behaves exactly as before. The same trap
recurs in `Drying & Sorting Report` — `"Draige Loss Kg's"` appears twice, at columns 21 and 23 —
which is why `dryingSorting.ts` parses by column index, never by label lookup.

## The receipts importer's per-stage presence rule

`Truck Reception` doesn't record which of the ~16 process stages a truck reached — it just has
whatever columns it has. Each stage is created for an imported receipt **if and only if at least
one of its mapped source columns is non-empty** in that row — never a fabricated spread of
progress. Two deliberate exceptions:

- **Gate entry (`n-gate`) is always created.** (Until Oct 2026 an empty tare step `n-tare` was too; the
  tare is now a field of the gross weight step `n-gross`, and `Truck Reception` has no column for it —
  see the `tare_never_recorded` data-quality finding.)
- **Bin, Stock, Drying, Other Activity, Ledger, Transfer decision, and Rejection
  (`n-bin`/`n-stock`/`n-drying`/`n-otheract`/`n-ledger`/`n-xferdec`/`n-reject`) are never created
  by the receipts importer.** `Truck Reception` captures none of them, so creating them would
  invent progress that never happened. Quality analysis (`n-qfs`) is created when moisture/KOR
  fields are present, but its pass/fail branch is deliberately left **unset** — the sheet has no
  real pass/fail signal to read, and guessing one would be fabrication. An admin records that
  decision afterward through the normal receipt UI, exactly as with any other receipt.
- **Two real stage fields have no equivalent in this export at all: `RM/FG` (`n-gate`) and `REF.`
  (`n-verify`).** They carry `v: ""` in `stages.ts` (the repo's own "no workbook backing" marker),
  not a guessed value.
- **Lot (`n-lot`) is the one exception, and it comes from a different importer, not this one.**
  `Truck Reception` still has no Lot column, so the receipts importer itself never creates
  `n-lot` — but the `DISCHARGEMENT` sheet (the `WarehouseDischarge` row above) is where a Lot is
  actually *assigned*, and importing it writes the real Lot Number onto the matching receipt. See
  "The Lot write-back" below.

## The Lot write-back (client call, Sept 2026: Lot, not FICHE, is the tracking key)

`DISCHARGEMENT` is the unit-warehouse offloading record — the point in the client's own process
where a Lot Number is assigned. Every one of its 454 rows carries both a Lot and the truck's
arrival FICHE, so importing it does two things, in order:

1. **Stores the sheet verbatim** in `WarehouseDischarge`, all 64 real columns — the same
   fabricate-nothing rule every other importer here follows.
2. **Writes that Lot onto the Receipt** the FICHE identifies — the only way a receipt ever gets a
   real Lot Number, since `Truck Reception` has none. This is a genuine write-back, not just a new
   table, so it has its own conflict rules, all reported and never silently applied:
   - **FICHE doesn't match any receipt** → skipped, reported (`fiche_not_matched`). Expected the
     first time a newer workbook arrives ahead of the receipts sheet.
   - **Two rows in the sheet claim the same FICHE** → skipped for both, reported
     (`fiche_duplicated_in_sheet`). Which Lot belongs to the receipt is unknowable; never
     "first row wins".
   - **That Lot is already held by a different receipt** in the same warehouse → skipped, reported.
     Reassigning would silently move a Lot between trucks.
   - **The receipt already holds that exact Lot** → a genuine no-op — this is what makes
     re-uploading the same file safe to do repeatedly.

**`Warehouse Receiving` (also `WarehouseDischarge`, above) deliberately does NOT do this write-back.**
It shares a table with `DISCHARGEMENT` — safe only because both key on the same
`(warehouseSite, Lot No)` composite — but it's a separate importer with its own commit function that
never calls the write-back step. Its 256 genuinely-new Yamoussoukro-side rows have no matching
receipt to write a Lot onto in this pass anyway; adding a second importer that could move a Lot
already assigned by `DISCHARGEMENT` was judged not worth the risk for this round.

**Lot uniqueness is enforced per warehouse, not globally.** Measured directly: the same physical
batch is a *different* Lot Number at each site — e.g. one fiche is Lot 20 at the unit warehouse and
a different lot at the central warehouse (measured at hundreds of fiche-matched rows disagreeing
this way — see `lot_namespace_disagreement`'s own affected count for the current figure). Each site
runs its own 1..N sequence, so a Lot number only means something together with its warehouse — the
`lot_namespace_disagreement` data-quality check reports every disagreement it finds, and the
receipt detail page's "Linked records" card shows both numbers side by side rather than picking
one.

## Dedup policy, per importer

- **Warehouse Transfers, Drying Batch, and Warehouse Discharges (Lot assignment)** have a real
  source-provided unique key (the sheet's own SN / Lot No). Re-uploading the same file is a plain
  database-level skip: rows whose key already exists are silently not re-inserted, and this is safe
  to do repeatedly. The Lot write-back on top of the discharge import has its own separate conflict
  handling — see above.
- **Truck Reception and Jute Bags movement have no such key** in the source — a receipt is
  identified by vehicle + date + supplier, and a jute-movement row's own `No` column has real
  duplicates in the source data, so it can't serve as one either. For these two, a likely-duplicate
  row is **flagged as a finding, never silently dropped or silently written** — matching this app's
  standing rule that a data-quality concern surfaces rather than blocks. At commit time, "skip rows
  that look like duplicates" is on by default; turning it off writes them anyway, since a flagged
  row might legitimately not be a duplicate.
- **Warehouse Receiving** keys on `(warehouseSite, Lot No)`, same as `DISCHARGEMENT` — the two
  importers share a table safely because they share that composite key.
- **Dispatch to Central, Drying Batch, Drying & Sorting Report, Warehouse activity Ledger, and
  Issued to Production** have no real source-provided key that's unique on its own (a voyage
  number, a Lot cell, or an S.No. each have real gaps or duplicates in these sheets — see the
  mapping table above for the specifics per sheet), so each gets a surrogate key scoped to
  `(source, sheetRow)` (Drying Batch instead uses `(warehouse, sn)` — see its table's own comment
  for why `sheetRow` alone isn't enough there). Re-uploading the identical file is still a safe
  no-op; a genuinely reshaped file gets new rows.
- **Suppliers** upserts per-row on the sheet's own supplier code — the canonical master, safe to
  re-upload any number of times.

## If the client sends an updated or reshaped version of one of these files

Update the corresponding `expectedHeader` list in `backend/src/domain/imports/registry.ts` (in the
specific importer file — `truckReception.ts`, `juteBagsMovement.ts`, `dryingSorting.ts`,
`suppliersMaster.ts`, `juteWarehouseTransfer.ts`, `warehouseDischarges.ts`,
`warehouseDispatches.ts`, `dryingBatch.ts`, `warehouseReceiving.ts`, `warehouseActivityLedger.ts`,
or `issuedToProduction.ts`) and this document together, so they can't drift apart. This is the same
"keep in sync by hand" discipline `packages/contract/src/data/stages.ts` already asks for with the
client's original HTML process maps — there is no automatic way to detect that a real-world sheet
changed shape, so the header-fingerprint check (see "The corruption case" above) is what catches a
mismatch at upload time rather than a schema diff at review time.

**Reproducing the current numbers.** Everything measured in this document and in the tests that
assert it comes from `npm -w backend run seed` (which reads `frontend/src/data/seed/*.json`,
regenerated from `Truck Reception`/`Jute Bags movement`/`Suppliers`/`Bouake Stock Reciving` by
`tools/extract-seed.py` and `tools/extract-jute.py`), followed by importing the remaining new
sheets through the UI: `DISCHARGEMENT` first (it writes onto receipts the seed must already
contain — importing it before the receipts it should match onto would just report more
`fiche_not_matched` rows, safe but incomplete until re-uploaded), then `Warehouse Receiving`,
`Drying Batch`, `Drying & Sorting Report`, `CHARGEMENT`, `Issued to Production Section`, and
`Warehouse activity Ledger` in any order — none of these six write onto a receipt stage, so their
order relative to each other and to `DISCHARGEMENT` doesn't matter. **Note:** with the seed already
containing all 986 receipts, re-uploading `Truck Reception` afterwards will flag all 986 rows as
likely duplicates (this importer has no natural key, only the vehicle + date + supplier
content-key heuristic) — correct existing behaviour, not a bug; `skipFlagged` defaults to true.
