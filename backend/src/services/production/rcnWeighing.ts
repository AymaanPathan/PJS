/**
 * Production Phase 1, step 3: weigh a load pallet by pallet (the client's "RCN Receipts Tally Sheet"). Production weighs
 * (user, 30 Nov 2026; routes/rcnReceipts.ts keeps it to Admin and the Production Incharge). No approval: whoever weighs saves.
 *
 * The empty pallets, dust and voids are no longer a load's: they are each production bin's day-end weights
 * (productionBins.ts, 1 Dec 2026), and saving those is what moves a load's net out of its warehouse bin. A pallet stays
 * correctable after that, and the stocks follow, so every change here is checked against them (assertStocksAfter).
 *
 * A load's own final weight is still saved by the production workbook upload: the client's tally sheet records the empty
 * pallets, dust and voids on each BTM's rows (saveFinalWeightIn). Such a load goes straight into the silos, as before.
 */
import type { Prisma } from "@prisma/client";
import { finalWeightError, palletBagsKg, palletError } from "@anagroci/contract/domain/rcnWeighing";
import type { RcnFinalWeightInput, RcnPalletInput, RcnReceipt } from "@anagroci/contract/types/rcnReceipt";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { blankToNull, loadView, receiptAt, type Actor } from "./rcnReceipts.js";
import { assertStocksAfter, stockSnapshot } from "./productionBins.js";
import { factoryBinCode } from "@anagroci/contract/domain/factoryBins";
import { listFactoryBins } from "./factoryBins.js";

/** fromUpload: a production workbook recording loads that already happened, not held back by the source bin's stock. */
type WeighOpts = { fromUpload?: boolean };

/**
 * A pallet as it is stored, once its values can be right. The bags' weight is typed on screen (1 Dec 2026). An uploaded tally
 * row may leave it blank, as the client's own sheets do (it is their =J*0.65): it is stored blank and counts that formula
 * (contract palletBagsKg), never written in as if someone had typed it.
 */
function palletData(input: RcnPalletInput, opts: WeighOpts = {}) {
  const blankBags = (input.bagsKg ?? "").trim() === "";
  const checked = opts.fromUpload && blankBags ? { ...input, bagsKg: String(palletBagsKg({ bags: input.bags ?? "" })) } : input;
  const problem = palletError(checked);
  if (problem) throw new ValidationError(problem);
  return { grossKg: input.grossKg!.trim(), bags: input.bags!.trim(), bagsKg: blankBags ? null : input.bagsKg!.trim(), factoryBin: input.factoryBin!.trim().toUpperCase() };
}

async function palletAt(tx: Prisma.TransactionClient, site: string, palletId: number) {
  const pallet = await tx.rcnPallet.findFirst({ where: { id: palletId, rcnReceipt: { batch: { warehouse: site } } } });
  if (!pallet) throw new ValidationError(`Pallet ${palletId} doesn't exist at ${site}.`);
  return pallet;
}

/**
 * On screen a pallet's production bin is picked from the factory's list (8 Dec 2026), and a new bin is added to the list
 * first, so a typo can't start a bin of its own. A pallet keeps a bin it already had. An upload records what its sheet says.
 */
async function assertListedBin(site: string, input: RcnPalletInput, had?: string): Promise<void> {
  const code = factoryBinCode(input.factoryBin);
  if (!code || code === factoryBinCode(had)) return;
  if (!(await listFactoryBins(site)).includes(code)) throw new ValidationError(`Production bin ${code} isn't in the list. Choose it from the list, or add it as a new production bin first.`);
}

export async function addPallet(site: string, actor: Actor, receiptId: string, input: RcnPalletInput): Promise<RcnReceipt> {
  await assertListedBin(site, input);
  return loadView(await prisma.$transaction((tx) => addPalletIn(tx, site, actor, receiptId, input)));
}

/** addPallet's rules inside the caller's transaction (the production workbook upload shares one). */
export async function addPalletIn(tx: Prisma.TransactionClient, site: string, actor: Actor, receiptId: string, input: RcnPalletInput) {
  const data = palletData(input);
  const receipt = await receiptAt(tx, site, receiptId);
  const before = await stockSnapshot(tx, receipt.batchCode);
  await tx.rcnPallet.create({ data: { ...data, rcnReceiptId: receipt.id, weighedById: actor.id } });
  await assertStocksAfter(tx, site, before, `This pallet on ${receipt.id}`);
  return receiptAt(tx, site, receipt.id);
}

/**
 * addPalletIn's rules for a whole tally sheet's worth of one load at once (the production workbook's RCN Tally Sheet):
 * the same checks per pallet, one write, one silo check — a load is 60–110 pallets in the client's file.
 */
export async function addPalletsIn(tx: Prisma.TransactionClient, site: string, actor: Actor, receiptId: string, inputs: RcnPalletInput[], opts: WeighOpts = {}) {
  const data = inputs.map((input) => palletData(input, opts));
  const receipt = await receiptAt(tx, site, receiptId);
  const before = await stockSnapshot(tx, receipt.batchCode);
  await tx.rcnPallet.createMany({ data: data.map((d) => ({ ...d, rcnReceiptId: receipt.id, weighedById: actor.id })) });
  await assertStocksAfter(tx, site, before, `These pallets on ${receipt.id}`, opts);
  return receiptAt(tx, site, receipt.id);
}

/** A typo on the scale is corrected in place; the pallet keeps its number. */
export async function updatePallet(site: string, actor: Actor, palletId: number, input: RcnPalletInput): Promise<RcnReceipt> {
  const had = await prisma.rcnPallet.findFirst({ where: { id: palletId, rcnReceipt: { batch: { warehouse: site } } }, select: { factoryBin: true } });
  await assertListedBin(site, input, had?.factoryBin);
  return loadView(await prisma.$transaction((tx) => updatePalletIn(tx, site, actor, palletId, input)));
}

export async function updatePalletIn(tx: Prisma.TransactionClient, site: string, _actor: Actor, palletId: number, input: RcnPalletInput) {
  const data = palletData(input);
  const pallet = await palletAt(tx, site, palletId);
  const receipt = await receiptAt(tx, site, pallet.rcnReceiptId);
  const before = await stockSnapshot(tx, receipt.batchCode);
  await tx.rcnPallet.update({ where: { id: pallet.id }, data });
  await assertStocksAfter(tx, site, before, `This change to ${receipt.id}`);
  return receiptAt(tx, site, receipt.id);
}

export async function deletePallet(site: string, _actor: Actor, palletId: number): Promise<RcnReceipt> {
  const row = await prisma.$transaction(async (tx) => {
    const pallet = await palletAt(tx, site, palletId);
    const receipt = await receiptAt(tx, site, pallet.rcnReceiptId);
    const before = await stockSnapshot(tx, receipt.batchCode);
    await tx.rcnPallet.delete({ where: { id: pallet.id } });
    await assertStocksAfter(tx, site, before, `Removing this pallet from ${receipt.id}`);
    return receiptAt(tx, site, receipt.id);
  });
  return loadView(row);
}

/**
 * A load's own empty pallets, dust and voids, as the client's tally sheet records them on its BTM's rows (the production
 * workbook upload, inside its transaction). Saved, the load's net leaves its source bin and net − dust − voids is in the
 * silos; saved again, it replaces what was there. On screen these are the production bins' day-end weights instead.
 */
export async function saveFinalWeightIn(tx: Prisma.TransactionClient, site: string, actor: Actor, receiptId: string, input: RcnFinalWeightInput, opts: WeighOpts = {}) {
  const receipt = await receiptAt(tx, site, receiptId);
  const before = await stockSnapshot(tx, receipt.batchCode);
  const problem = finalWeightError(input, receipt.pallets);
  if (problem) throw new ValidationError(problem);

  const stacks = (input.emptyPallets ?? []).filter((s) => blankToNull(s.weightKg) !== null);
  await tx.rcnEmptyPalletStack.deleteMany({ where: { rcnReceiptId: receipt.id } });
  await tx.rcnEmptyPalletStack.createMany({
    data: stacks.map((s) => ({ rcnReceiptId: receipt.id, weightKg: s.weightKg!.trim(), count: blankToNull(s.count) })),
  });
  await tx.rcnReceipt.update({
    where: { id: receipt.id },
    data: { dustKg: blankToNull(input.dustKg), voidsKg: blankToNull(input.voidsKg), finalisedById: actor.id, finalisedAt: new Date() },
  });
  await assertStocksAfter(tx, site, before, `The final weight of ${receipt.id}`, opts);
  return receiptAt(tx, site, receipt.id);
}
