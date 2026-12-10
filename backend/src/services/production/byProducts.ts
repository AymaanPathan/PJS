/**
 * The trucks taking a by-product out, through the common gate procedure, and the boiler burning shell: the factory's,
 * shared by its batches. Only what leaves is tracked: no store, no opening or closing stock (9 Dec 2026, user).
 */
import type { Prisma } from "@prisma/client";
import { boilerError, truckDateError, truckError, truckNetKg, truckStatus, type Stream } from "@anagroci/contract/domain/byProducts";
import { isIsoDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import type { BoilerInput, BoilerReadingView, TruckInput, TruckView } from "@anagroci/contract/types/lots";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { blankToNull } from "./rcnReceipts.js";

type Tx = Prisma.TransactionClient;
const name = { select: { displayName: true } };

// ── Trucks ──────────────────────────────────────────────────────────────────────────────────────

const TRUCK_INCLUDE = { createdBy: name } satisfies Prisma.TruckMovementInclude;
type TruckRow = Prisma.TruckMovementGetPayload<{ include: typeof TRUCK_INCLUDE }>;

function truckView(t: TruckRow): TruckView {
  return {
    id: t.id, stream: t.stream as Stream, date: t.date, truckNo: t.truckNo, driver: t.driver ?? "", documentsChecked: t.documentsChecked,
    tareKg: t.tareKg ?? "", grossKg: t.grossKg ?? "", netKg: truckNetKg(t), slipNo: t.slipNo ?? "", buyer: t.buyer ?? "", category: t.category ?? "",
    price: t.price ?? "", status: truckStatus(t), createdBy: t.createdBy.displayName, createdAt: t.createdAt.toISOString(),
  };
}

export async function listTrucks(site: string): Promise<TruckView[]> {
  const rows = await prisma.truckMovement.findMany({ where: { warehouse: site }, include: TRUCK_INCLUDE, orderBy: { id: "desc" } });
  return rows.map(truckView);
}

function truckData(input: TruckInput, date: string) {
  return {
    stream: input.stream!, date, truckNo: input.truckNo!.trim(), driver: blankToNull(input.driver), documentsChecked: Boolean(input.documentsChecked),
    tareKg: blankToNull(input.tareKg), grossKg: blankToNull(input.grossKg), slipNo: blankToNull(input.slipNo), buyer: blankToNull(input.buyer),
    category: blankToNull(input.category), price: blankToNull(input.price),
  };
}

function checkTruck(input: TruckInput): string {
  const date = (input.date ?? "").trim();
  if (date && !isIsoDate(date)) throw new ValidationError("A date is required.");
  const problem = truckError({ ...input, date });
  if (problem) throw new ValidationError(problem);
  return date;
}

/** Typed by a person: a truck can't be at the gate tomorrow. A workbook row (addTruckIn alone) is stored as it is. */
function checkTypedDate(input: TruckInput): void {
  const problem = truckDateError(input.date, todayIso());
  if (problem) throw new ValidationError(problem);
}

export async function addTruck(site: string, actorId: string, input: TruckInput): Promise<TruckView> {
  checkTypedDate(input);
  return truckView(await prisma.$transaction((tx) => addTruckIn(tx, site, actorId, input)));
}

export async function addTruckIn(tx: Tx, site: string, actorId: string, input: TruckInput): Promise<TruckRow> {
  const date = checkTruck(input);
  return tx.truckMovement.create({ data: { warehouse: site, ...truckData(input, date), createdById: actorId }, include: TRUCK_INCLUDE });
}

export async function updateTruck(site: string, id: number, input: TruckInput): Promise<TruckView> {
  checkTypedDate(input);
  return truckView(await prisma.$transaction((tx) => updateTruckIn(tx, site, id, input)));
}

/** A truck is filled in as it moves through the gate; once it has both weights and its vendor it has left, and is closed. */
export async function updateTruckIn(tx: Tx, site: string, id: number, input: TruckInput): Promise<TruckRow> {
  const saved = await tx.truckMovement.findFirst({ where: { id, warehouse: site } });
  if (!saved) throw new ValidationError(`Truck ${id} doesn't exist at ${site}.`);
  if (truckStatus(saved) === "closed") throw new ValidationError(`Truck ${saved.truckNo} has left; it can't be changed.`);
  const date = checkTruck(input);
  return tx.truckMovement.update({ where: { id }, data: truckData(input, date), include: TRUCK_INCLUDE });
}

/** A truck still at the gate entered by mistake. One that has left stays on record. */
export async function deleteTruck(site: string, id: number): Promise<void> {
  const saved = await prisma.truckMovement.findFirst({ where: { id, warehouse: site } });
  if (!saved) throw new ValidationError(`Truck ${id} doesn't exist at ${site}.`);
  if (truckStatus(saved) === "closed") throw new ValidationError(`Truck ${saved.truckNo} has left; it stays on record.`);
  await prisma.truckMovement.delete({ where: { id } });
}

// ── Boiler ──────────────────────────────────────────────────────────────────────────────────────

const boilerView = (b: Prisma.BoilerReadingGetPayload<{ include: { createdBy: typeof name } }>): BoilerReadingView => ({
  id: b.id, date: b.date, shellKg: b.shellKg, runningHours: b.runningHours ?? "", createdBy: b.createdBy.displayName,
});

export async function listBoilerReadings(site: string): Promise<BoilerReadingView[]> {
  const rows = await prisma.boilerReading.findMany({ where: { warehouse: site }, include: { createdBy: name }, orderBy: [{ date: "desc" }, { id: "desc" }] });
  return rows.map(boilerView);
}

export async function addBoilerReading(site: string, actorId: string, input: BoilerInput): Promise<BoilerReadingView> {
  return boilerView(await prisma.$transaction((tx) => addBoilerReadingIn(tx, site, actorId, input)));
}

export async function addBoilerReadingIn(tx: Tx, site: string, actorId: string, input: BoilerInput) {
  const date = (input.date ?? "").trim();
  if (date && !isIsoDate(date)) throw new ValidationError("A date is required.");
  const problem = boilerError({ ...input, date });
  if (problem) throw new ValidationError(problem);
  return tx.boilerReading.create({ data: { warehouse: site, date, shellKg: input.shellKg!.trim(), runningHours: blankToNull(input.runningHours), createdById: actorId }, include: { createdBy: name } });
}

export async function deleteBoilerReading(site: string, id: number): Promise<void> {
  const saved = await prisma.boilerReading.findFirst({ where: { id, warehouse: site } });
  if (!saved) throw new ValidationError(`Boiler reading ${id} doesn't exist at ${site}.`);
  await prisma.boilerReading.delete({ where: { id } });
}
