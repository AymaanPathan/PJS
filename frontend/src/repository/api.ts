/**
 * The HTTP client. Everything the app persists goes through here.
 *
 * Same-origin /api in both dev and prod — vite proxies it, nginx proxies it — so the browser never
 * needs CORS and there is no API base URL to configure per environment.
 */
import type { QualityChecksView, QualitySubmissionKind, QualitySubmissionView } from "@anagroci/contract/domain/qualityChecks";
import type { QualityRequestKind, QualityRequestScope, QualityRequestView } from "@anagroci/contract/domain/qualityRequests";
import type { TransferDestination } from "@anagroci/contract/domain/transfers";
import type {
  ReceiptRecord, LedgerRow, LedgerEntries, Masters, Supplier, DryingJob, DeliveryPlan, DeliveryPlanDetail, UploadIssueRecord, FieldChangeRecord, SiteFieldChangeRecord, SupplierReferences, SupplierDetail, SupplierAnalytics, ReceiptPlanInfo, TransferRequest, TransferLot,
} from "@anagroci/contract/types/receipt";
import type { ChangeLogRecord } from "@anagroci/contract/types/changeLog";
import type { FicheView } from "@anagroci/contract/domain/fiche";
import type { FicheNumberUse, TransferDocumentKind, TransferDocumentsView } from "@anagroci/contract/domain/transferDocuments";
import type {
  UserView, SubmissionView, BranchManagerView, SupplierRequestView,
} from "@anagroci/contract/types/user";
import type { BatchTruckRow } from "@anagroci/contract/data/batchEntry";
import type { AvailableBin, BatchDetail, BatchSummary } from "@anagroci/contract/types/productionBatch";
import type { PeelingDayInput } from "@anagroci/contract/domain/peeling";
import type { MachinePeelingInput } from "@anagroci/contract/domain/machinePeeling";
import type { BatchLots, BoilerInput, ByProductsView, BoilerReadingView, CoolingStockReport, CookRunInput, CookRunPatch, LotEntryInput, LotPatch, LotView, ShellingDayInput, TruckInput, TruckView } from "@anagroci/contract/types/lots";
import type { BatchCalibration, ManualCalibrationInput, SiloStockReport, SizingCheck, SizingCheckInput } from "@anagroci/contract/types/calibration";
import type { SiloSize } from "@anagroci/contract/domain/calibration";
import type { PackedOutInput, PackingData, PackingInput } from "@anagroci/contract/domain/packing";
import type { TraceabilityData } from "@anagroci/contract/domain/traceability";
import type { MoistureCheckInput, RcnIssueInput, RcnPalletInput, RcnReceipt, RcnReceiptInput } from "@anagroci/contract/types/rcnReceipt";
import type { BinStockReport, DayEndInput, DayEndSummary, ProductionBinsView, TakeOutInput } from "@anagroci/contract/types/productionBins";
import type { PortalYears } from "@anagroci/contract/domain/portalYear";
import type { CarryForwardView, YearCarryDraft } from "@anagroci/contract/domain/yearCarry";
import type { DemoPeople } from "@anagroci/contract/types/demo";
import { APP_ROOT } from "../config/appMode";
import type { ProductionApproval } from "@anagroci/contract/domain/productionApprovals";

/** /demo/api in demo mode, which nginx and Vite send to the demo server; /2027/api in that year's portal (config/appMode.ts). */
export const BASE = `${APP_ROOT}${import.meta.env.VITE_API_BASE ?? "/api"}`;

export class ApiError extends Error {
  // Written out longhand rather than as a parameter property: the app's tsconfig sets
  // erasableSyntaxOnly, which disallows that shorthand.
  status: number;
  /** The `detail` field a rejected import carries (e.g. expected-vs-actual header on a shape
   * mismatch) — undefined for every other endpoint, which never sends one. */
  detail?: unknown;
  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** Reads a fetch Response's {error, detail?} body, falling back to the status line for a
 * non-JSON error — shared by the JSON request() path and the raw multipart upload below. */
/** No connection to the server: the browser's own words for it ("Failed to fetch") say nothing a person can act on. */
const NO_CONNECTION = "Couldn't reach the server. Check the internet connection and try again.";

/** What a failed answer means, in words, when the server didn't say why itself (a proxy's page, a crash). */
function plainHttpError(status: number, statusText: string): string {
  if (status === 413) return "The file is too big to upload. Take the photo again at a lower size, or scan it as a PDF.";
  if (status === 502 || status === 503 || status === 504) return `The server isn't answering right now (${status}). Try again in a moment.`;
  if (status >= 500) return `The server had a problem (${status}) and nothing was changed. Try again in a moment.`;
  return `The request was refused (${status}${statusText ? ` ${statusText}` : ""}).`;
}

async function errorFromResponse(res: Response): Promise<ApiError> {
  let message = plainHttpError(res.status, res.statusText);
  let detail: unknown;
  try {
    const body = await res.json();
    if (body?.error) message = body.error;
    detail = body?.detail;
  } catch { /* non-JSON error body */ }
  return new ApiError(message, res.status, detail);
}

/** Writes answer { data, warnings } so a data-quality problem can surface at the point of capture. */
export interface Written<T> { data: T; warnings: string[] }

/** Fired when any call comes back 401 (session expired or revoked), so AuthContext can drop back to
 * the login screen without every caller handling it. Login itself is exempt — a wrong password is a
 * 401 the login form shows inline, not an expired session. */
export const UNAUTHORIZED_EVENT = "anagroci:unauthorized";

function checkUnauthorized(res: Response, path: string) {
  if (res.status === 401 && path !== "/auth/login") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
}

/** fetch(), with no connection turned into an ApiError (status 0) that says so plainly. */
async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(NO_CONNECTION, 0);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(`${BASE}${path}`, {
    ...init,
    // The session is an httpOnly cookie; same-origin sends it by default, this covers `vite dev`
    // against a backend on another port.
    credentials: "include",
    // Only when there is a body: Fastify answers a body-less request that claims to be JSON with a 500
    // (a DELETE, or a POST like "mark reviewed"), which is not an error the person caused.
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) },
  });
  checkUnauthorized(res, path);
  if (!res.ok) throw await errorFromResponse(res);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const unwrap = <T>(r: Written<T> | T): Written<T> =>
  r && typeof r === "object" && "data" in (r as any)
    ? (r as Written<T>)
    : { data: r as T, warnings: [] };

const withWarehouse = (path: string, warehouse?: string) =>
  warehouse ? `${path}${path.includes("?") ? "&" : "?"}warehouse=${encodeURIComponent(warehouse)}` : path;

/** Downloads a workbook file. Returns it for the caller to save rather than pointing a link at the URL,
 * so a 401/403 shows as a message instead of JSON in a new tab. */
async function fetchWorkbookFile(path: string): Promise<{ blob: Blob; filename: string; exported: number; withoutDate: number }> {
  const res = await send(`${BASE}${path}`, { credentials: "include" });
  checkUnauthorized(res, path);
  if (!res.ok) throw await errorFromResponse(res);
  const filename = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "ANAGROCI workbook.xlsx";
  return {
    blob: await res.blob(),
    filename,
    exported: Number(res.headers.get("x-rows-exported") ?? 0),
    withoutDate: Number(res.headers.get("x-rows-without-date") ?? 0),
  };
}

/** Multipart upload — the calls here that aren't JSON, so they can't go through request(): a FormData
 * body needs the browser's own multipart Content-Type (with boundary), never "application/json". Writes nothing. */
async function postWorkbookFile<T = WorkbookPreview>(path: string, file: File | File[], warehouse?: string): Promise<T> {
  const form = new FormData();
  if (warehouse) form.append("warehouse", warehouse); // fields before the file, so the server has it when it reads the file
  // The production upload takes several of the floor's files at once, each as its own "file" part.
  for (const f of Array.isArray(file) ? file : [file]) form.append("file", f);
  const res = await send(`${BASE}${path}`, { method: "POST", body: form, credentials: "include" });
  checkUnauthorized(res, path);
  if (!res.ok) throw await errorFromResponse(res);
  return res.json();
}

/** How long a file upload may take before it is given up on: a slow warehouse connection, plus the server reading the fiche. */
const UPLOAD_TIMEOUT_MS = 3 * 60 * 1000;

/**
 * Sends a file (multipart) and reports how much of it has gone, which fetch() can't: `onSent` gets 0…1 as the bytes leave,
 * then 1 once the server has them all and is working on its answer. Every way it can fail ends in an ApiError with a message
 * a person can act on: no connection, too slow, too big, the server's own reason, or a server fault.
 */
function uploadWithProgress<T>(path: string, form: FormData, onSent?: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onSent?.(e.loaded / e.total); };
    xhr.upload.onload = () => onSent?.(1);
    xhr.onerror = () => reject(new ApiError(`${NO_CONNECTION} Nothing was uploaded.`, 0));
    xhr.ontimeout = () => reject(new ApiError("The upload took too long and was stopped. Check the connection, or try a smaller photo or scan.", 0));
    xhr.onabort = () => reject(new ApiError("The upload was stopped before it finished. Try again.", 0));
    xhr.onload = () => {
      if (xhr.status === 401 && path !== "/auth/login") window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
      let body: { error?: string; detail?: unknown } | null = null;
      try { body = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* a proxy's HTML error page */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        if (body === null) reject(new ApiError("The server's answer couldn't be read. Reload the page to see whether the file was kept.", xhr.status));
        else resolve(body as T);
        return;
      }
      reject(new ApiError(body?.error ?? plainHttpError(xhr.status, xhr.statusText), xhr.status, body?.detail));
    };
    xhr.send(form);
  });
}

/** A truck's fiche photo or scan (multipart field "file"): kept on the receipt and read; answers with what was read. */
async function postFicheFile(receiptId: string, file: Blob, fileName: string, onSent?: (fraction: number) => void): Promise<FicheView> {
  const form = new FormData();
  form.append("file", file, fileName);
  return uploadWithProgress<FicheView>(`/receipts/${encodeURIComponent(receiptId)}/fiche`, form, onSent);
}

/** One of a BKT's two fiches (multipart field "file"): kept on the BKT and read; answers with both of its fiches. */
async function postTransferDocument(transferId: string, kind: TransferDocumentKind, file: Blob, fileName: string, onSent?: (fraction: number) => void): Promise<TransferDocumentsView> {
  const form = new FormData();
  form.append("file", file, fileName);
  return uploadWithProgress<TransferDocumentsView>(`/transfers/${encodeURIComponent(transferId)}/documents/${kind}`, form, onSent);
}

/** The factory an admin chose on Production (state/productionFactory.tsx); undefined = the caller's own. */
let productionFactory: string | undefined;
export function setProductionFactory(name: string | undefined) {
  productionFactory = name;
}
/** A Batch & Intake path, for the chosen factory. */
const prod = (path: string) => withWarehouse(path, productionFactory);

export const api = {
  // ── Identity, users, approvals — their own capability, not part of TrackingApi (see
  // state/AuthContext.tsx and the hooks in state/userManagement.ts). ────────────────────────────
  login: (username: string, password: string) =>
    request<UserView>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  me: () => request<UserView>("/auth/me"),

  years: () => request<PortalYears>("/years"),
  /** An Admin only. Builds the year's tables, so it takes some seconds. */
  openYear: (year: number) => request<PortalYears>("/years", { method: "POST", body: JSON.stringify({ year }) }),

  // Demo mode only: the real server has none of these.
  demoPeople: () => request<DemoPeople>("/demo/people"),
  switchDemoPerson: (username: string) => request<UserView>("/demo/switch", { method: "POST", body: JSON.stringify({ username }) }),

  listUsers: () => request<UserView[]>("/users"),
  createUser: (u: { username: string; password: string; displayName?: string; role: string; warehouse?: string | null }) =>
    request<UserView>("/users", { method: "POST", body: JSON.stringify(u) }),
  updateUser: (id: string, patch: { displayName?: string; role?: string; warehouse?: string | null; active?: boolean; password?: string }) =>
    request<UserView>(`/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  submitForm: (receiptId: string, values: Record<string, Record<string, string>>) =>
    request<{ id: string }>(`/receipts/${encodeURIComponent(receiptId)}/submissions`, { method: "POST", body: JSON.stringify({ values }) }),
  /** Price Approval's corrected reception details and the reason, for the Warehouse Incharge to approve (contract domain/receptionCorrection.ts). */
  requestCorrection: (receiptId: string, values: Record<string, Record<string, string>>, message: string) =>
    request<{ id: string }>(`/receipts/${encodeURIComponent(receiptId)}/corrections`, { method: "POST", body: JSON.stringify({ values, message }) }),
  listSubmissions: (q: { status?: string; receiptId?: string } = {}) => {
    const p = new URLSearchParams();
    if (q.status) p.set("status", q.status);
    if (q.receiptId) p.set("receiptId", q.receiptId);
    return request<SubmissionView[]>(`/submissions${p.toString() ? `?${p}` : ""}`);
  },
  /** The QFS Officer's list: every quality check at the warehouse, by section (contract domain/qualityChecks.ts). */
  qualityChecks: (warehouse?: string) => request<QualityChecksView>(withWarehouse("/quality-checks", warehouse)),
  /** A QFS Officer's drying, transfer lot or triage check, sent for the Warehouse Incharge's approval. */
  submitQualityCheck: (kind: QualitySubmissionKind, targetId: string, values: Record<string, string>) =>
    request<QualitySubmissionView>("/quality-submissions", { method: "POST", body: JSON.stringify({ kind, targetId, values }) }),
  /** The Incharge's drying form opened: asks the QFS Officer for its quality at once (contract domain/qualityRequests.ts). */
  openQualityRequest: (kind: QualityRequestKind, scope: QualityRequestScope) =>
    request<QualityRequestView>("/quality-requests", { method: "POST", body: JSON.stringify({ kind, scope }) }),
  /** The drying form still open for a truck, Bin or round, if any: the page opens it again. */
  findQualityRequest: (kind: QualityRequestKind, scope: QualityRequestScope) =>
    request<{ request: QualityRequestView | null }>("/quality-requests/find", { method: "POST", body: JSON.stringify({ kind, scope }) }),
  getQualityRequest: (id: number) => request<QualityRequestView>(`/quality-requests/${id}`),
  /** The Incharge clicked Cancel on the drying form. */
  cancelQualityRequest: (id: number) => request<QualityRequestView>(`/quality-requests/${id}/cancel`, { method: "POST" }),
  /** The QFS Officer's reading for an open drying form: sent to Approvals. */
  answerQualityRequest: (id: number, values: Record<string, string>) =>
    request<QualitySubmissionView>(`/quality-requests/${id}/answer`, { method: "POST", body: JSON.stringify({ values }) }),
  listQualitySubmissions: (q: { status?: string } = {}) => request<QualitySubmissionView[]>(`/quality-submissions${q.status ? `?status=${encodeURIComponent(q.status)}` : ""}`),
  approveQualityCheck: (id: number, body: { destinationBin?: string } = {}) =>
    request<{ ok: boolean }>(`/quality-submissions/${id}/approve`, { method: "POST", body: JSON.stringify(body) }),
  rejectQualityCheck: (id: number, reason: string) =>
    request<{ ok: boolean }>(`/quality-submissions/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),
  approveSubmission: (id: string) => request<{ ok: boolean }>(`/submissions/${encodeURIComponent(id)}/approve`, { method: "POST" }),
  rejectSubmission: (id: string, reason: string) =>
    request<{ ok: boolean }>(`/submissions/${encodeURIComponent(id)}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),

  listBranchManagers: () => request<BranchManagerView[]>("/branch-managers"),
  setBranchManagerSuppliers: (id: string, codes: string[]) =>
    request<{ ok: boolean }>(`/branch-managers/${encodeURIComponent(id)}/suppliers`, { method: "PUT", body: JSON.stringify({ codes }) }),
  mySuppliers: () => request<Supplier[]>("/my-suppliers"),
  requestSupplier: (name: string, code?: string) =>
    request<{ id: string }>("/supplier-requests", { method: "POST", body: JSON.stringify({ name, code }) }),
  listSupplierRequests: (status?: string) =>
    request<SupplierRequestView[]>(`/supplier-requests${status ? `?status=${status}` : ""}`),
  approveSupplierRequest: (id: string, code?: string) =>
    request<{ ok: boolean }>(`/supplier-requests/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({ code }) }),
  rejectSupplierRequest: (id: string, reason: string) =>
    request<{ ok: boolean }>(`/supplier-requests/${encodeURIComponent(id)}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),

  listReceipts: () => request<ReceiptRecord[]>("/receipts"),
  getReceipt: (id: string) => request<ReceiptRecord>(`/receipts/${encodeURIComponent(id)}`),

  /** `warehouse` scopes the new receipt to a site (e.g. "BOUAKE") — see createReceipt in
   * services/receipts.ts. Recording the arrival is what issues the Receipt ID, so the server also
   * takes the arrival date (the year in the ID) and, optionally, the Delivery Plan the truck is
   * arriving against — which copies its supplier and warehouse onto the receipt. */
  createReceipt: (warehouse?: string, opts: { arrivalDate?: string; deliveryPlanId?: string } = {}) =>
    request<ReceiptRecord>("/receipts", {
      method: "POST",
      body: JSON.stringify({ ...(warehouse ? { warehouse } : {}), ...opts }),
    }),

  /** Several trucks at once — all or nothing; a rejected row's message names it ("Row 3: …") and
   * nothing is created. Returns the new receipt ids in row order. */
  /** `deliveryPlanIds` lines up with `rows` (null = no plan); leave it out and every truck is unplanned. */
  createReceiptsBatch: (warehouse: string, rows: BatchTruckRow[], deliveryPlanIds?: (string | null)[]) =>
    request<{ ids: string[] }>("/receipts/batch", { method: "POST", body: JSON.stringify({ warehouse, rows, ...(deliveryPlanIds?.some(Boolean) ? { deliveryPlanIds } : {}) }) }),

  patchReceipt: async (id: string, patch: Partial<ReceiptRecord>) =>
    unwrap(await request<Written<ReceiptRecord>>(`/receipts/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify(patch),
    })),

  /** Batched: one request per stage flush, not one per keystroke. */
  patchStage: async (id: string, stageId: string, fields: Record<string, string>) =>
    unwrap(await request<Written<ReceiptRecord>>(
      `/receipts/${encodeURIComponent(id)}/stages/${encodeURIComponent(stageId)}`,
      { method: "PATCH", body: JSON.stringify({ fields }) }
    )),

  setBranch: async (id: string, stageId: string, branchId: string, reason?: string) =>
    unwrap(await request<Written<ReceiptRecord>>(`/receipts/${encodeURIComponent(id)}/branch`, {
      method: "POST", body: JSON.stringify({ stageId, branchId, reason }),
    })),

  listLedgers: () => request<LedgerEntries>("/jute-ledgers"),
  addLedgerEntry: async (ledgerId: string, row: LedgerRow) =>
    unwrap(await request<Written<LedgerRow>>(`/jute-ledgers/${encodeURIComponent(ledgerId)}/entries`, {
      method: "POST", body: JSON.stringify({ row }),
    })),

  masters: () => request<Masters>("/masters"),
  addSupplier: (s: Supplier) => request<Supplier>("/masters/suppliers", { method: "POST", body: JSON.stringify(s) }),
  suggestSupplierCode: (name: string) => request<{ code: string }>(`/masters/suppliers/suggest-code?name=${encodeURIComponent(name)}`),
  createSupplier: (s: SupplierInput) => request<Supplier>("/masters/suppliers", { method: "POST", body: JSON.stringify(s) }),
  /** The supplier page: register details plus the figures worked out from its trucks, plans and jute. Admin / Incharge only. */
  getSupplier: (code: string) => request<SupplierDetail>(`/masters/suppliers/${encodeURIComponent(code)}`),
  updateSupplier: (code: string, patch: SupplierInput) =>
    request<Supplier>(`/masters/suppliers/${encodeURIComponent(code)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  /** Deletes when nothing uses the supplier; otherwise makes it inactive. `deleted` says which happened. */
  removeSupplier: (code: string) =>
    request<{ deleted: boolean; deactivated: boolean; references: SupplierReferences }>(`/masters/suppliers/${encodeURIComponent(code)}`, { method: "DELETE" }),
  addWarehouse: (name: string, classification?: { kind?: string; site?: string; type?: string }) =>
    request<unknown>("/masters/warehouses", { method: "POST", body: JSON.stringify({ name, ...classification }) }),
  /** Admin only: assign (or clear, with null) a site's Unit/Central type. */
  setWarehouseType: (name: string, type: string | null) =>
    request<unknown>(`/masters/warehouses/${encodeURIComponent(name)}`, { method: "PATCH", body: JSON.stringify({ type }) }),
  /** The code printed into every ID issued at a site (REC-<code>-2027-001). Admin only. */
  setWarehouseCode: (name: string, code: string | null) =>
    request<unknown>(`/masters/warehouses/${encodeURIComponent(name)}`, { method: "PATCH", body: JSON.stringify({ code }) }),

  listFieldChanges: (receiptId: string) => request<FieldChangeRecord[]>(`/receipts/${encodeURIComponent(receiptId)}/field-changes`),
  /** The Logs page: every field change on a warehouse's trucks (Warehouse Incharge: their own; admin: any). Dates are ISO, inclusive. */
  listSiteFieldChanges: (warehouse?: string, from?: string, to?: string) => {
    const q = new URLSearchParams(Object.entries({ warehouse, from, to }).filter((e): e is [string, string] => Boolean(e[1])));
    return request<SiteFieldChangeRecord[]>(`/field-changes${q.size ? `?${q}` : ""}`);
  },
  /** The Logs page: every other saved change at a warehouse — transfers, delivery plans, masters, production… Same scoping and dates. */
  listChangeLog: (warehouse?: string, from?: string, to?: string) => {
    const q = new URLSearchParams(Object.entries({ warehouse, from, to }).filter((e): e is [string, string] => Boolean(e[1])));
    return request<ChangeLogRecord[]>(`/change-log${q.size ? `?${q}` : ""}`);
  },
  /**
   * Production's log (Admin and Production Incharge): every saved change at the chosen factory's production, newest first,
   * between two dates; one load's own history with `load`.
   */
  listProductionLogs: (from?: string, to?: string, load?: string) => {
    const q = new URLSearchParams(Object.entries({ from, to, load }).filter((e): e is [string, string] => Boolean(e[1])));
    return request<ChangeLogRecord[]>(prod(`/production/logs${q.size ? `?${q}` : ""}`));
  },
  listUploadIssues: (receiptId: string) => request<UploadIssueRecord[]>(`/receipts/${encodeURIComponent(receiptId)}/upload-issues`),
  reviewUploadIssue: (receiptId: string, issueId: string) =>
    request<UploadIssueRecord>(`/receipts/${encodeURIComponent(receiptId)}/upload-issues/${encodeURIComponent(issueId)}/review`, { method: "POST" }),
  getDeliveryPlan: (id: string) => request<DeliveryPlanDetail>(`/delivery-plans/${encodeURIComponent(id)}`),
  /** "Drying: Yes". Issues the Lot for drying and returns the updated receipt. */
  startDrying: (receiptId: string, body: DryingStartPayload) =>
    request<ReceiptRecord>(`/receipts/${encodeURIComponent(receiptId)}/drying`, { method: "POST", body: JSON.stringify(body) }),
  /** A sun-drying round's return: what came back from the yard. The weight loss is worked out by the server. */
  returnDrying: (batchId: string, body: DryingReturnPayload) =>
    request<unknown>(`/drying-batches/${encodeURIComponent(batchId)}/return`, { method: "POST", body: JSON.stringify(body) }),
  /** The Bins of a warehouse with their stock: the Warehouse activities list. */
  /** This warehouse's Bins; with `unassigned`, the master's Bins with no warehouse instead. */
  listBins: (warehouse?: string, unassigned = false) =>
    request<SiteBinSummary[]>(`${withWarehouse("/bins", warehouse)}${unassigned ? `${warehouse ? "&" : "?"}unassigned=1` : ""}`),
  /** One Bin: its stock and Lots, what moved in and out, its dryings and its activities. */
  getBin: (code: string, warehouse?: string) => request<SiteBinDetail>(withWarehouse(`/bins/${encodeURIComponent(code)}`, warehouse)),
  /** "Does this Bin need drying?" — yes or no; answers the Bin as it now stands. */
  setBinDryingDecision: (code: string, warehouse: string | undefined, answer: "yes" | "no") =>
    request<SiteBinDetail>(withWarehouse(`/bins/${encodeURIComponent(code)}/drying-decision`, warehouse), { method: "PUT", body: JSON.stringify({ answer }) }),
  /** A new entry in one of the Bin's ledgers (n-otheract / n-ledger). */
  addBinEntry: (code: string, warehouse: string | undefined, stageId: string, fields: Record<string, string>) =>
    request<BinActivityEntryView>(withWarehouse(`/bins/${encodeURIComponent(code)}/stages/${encodeURIComponent(stageId)}/entries`, warehouse), { method: "POST", body: JSON.stringify({ fields }) }),
  /** Changes the given fields of one entry of the Bin's ledgers. */
  updateBinEntry: (code: string, warehouse: string | undefined, id: number, fields: Record<string, string>) =>
    request<BinActivityEntryView>(withWarehouse(`/bins/${encodeURIComponent(code)}/entries/${id}`, warehouse), { method: "PATCH", body: JSON.stringify({ fields }) }),
  /** RCN moved from this Bin to another of the warehouse's; answers the Bin as it now stands. */
  moveBetweenBins: (code: string, warehouse: string | undefined, body: { toBin: string; kg: string; bags: string; date: string }) =>
    request<SiteBinDetail>(withWarehouse(`/bins/${encodeURIComponent(code)}/moves`, warehouse), { method: "POST", body: JSON.stringify(body) }),
  /** Sun drying from this Bin: round 1. Its return and quality check are returnDrying / checkDrying. */
  startBinDrying: (code: string, warehouse: string | undefined, body: BinDryingStartPayload) =>
    request<unknown>(withWarehouse(`/bins/${encodeURIComponent(code)}/drying`, warehouse), { method: "POST", body: JSON.stringify(body) }),
  /** A round's quality check: into a new Bin, back out as the next round, or straight to production. */
  checkDrying: (batchId: string, body: DryingCheckPayload) =>
    request<unknown>(`/drying-batches/${encodeURIComponent(batchId)}/check`, { method: "POST", body: JSON.stringify(body) }),
  /** The negotiated price per kg: set directly by Price Approval (or an Admin). Returns the updated receipt. */
  setPrice: (receiptId: string, price: string) =>
    request<ReceiptRecord>(`/receipts/${encodeURIComponent(receiptId)}/price`, { method: "PUT", body: JSON.stringify({ price }) }),
  /** Closes the bin allocation: stamps today's date and who. Returns the updated receipt. */
  finaliseBin: (receiptId: string) => request<ReceiptRecord>(`/receipts/${encodeURIComponent(receiptId)}/bin/finalise`, { method: "POST" }),
  /** Admin only: reopens a locked record or finalised bin, with the reason that goes on the timeline. */
  reopenRecord: (receiptId: string, reason: string) =>
    request<ReceiptRecord>(`/receipts/${encodeURIComponent(receiptId)}/reopen`, { method: "POST", body: JSON.stringify({ reason }) }),
  listDeliveryPlans: (warehouse?: string) => request<DeliveryPlan[]>(withWarehouse("/delivery-plans", warehouse)),
  createDeliveryPlan: (plan: DeliveryPlanPayload) =>
    request<DeliveryPlan>("/delivery-plans", { method: "POST", body: JSON.stringify(plan) }),
  updateDeliveryPlan: (id: string, patch: DeliveryPlanPayload) =>
    request<DeliveryPlan>(`/delivery-plans/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),

  /** Reception Type, exception flags, plan link and approval for every receipt at a site. Warehouse Incharge / admin only. */
  listReceiptPlanInfo: (warehouse?: string) => request<ReceiptPlanInfo[]>(withWarehouse("/receipts/plan-info", warehouse)),
  getReceiptPlanInfo: (receiptId: string) => request<ReceiptPlanInfo>(`/receipts/${encodeURIComponent(receiptId)}/plan-info`),
  approveReceiptException: (receiptId: string, note?: string) =>
    request<ReceiptPlanInfo>(`/receipts/${encodeURIComponent(receiptId)}/exception-approval`, { method: "POST", body: JSON.stringify({ note }) }),
  linkReceiptToPlan: (receiptId: string, deliveryPlanId: string) =>
    request<ReceiptPlanInfo>(`/receipts/${encodeURIComponent(receiptId)}/delivery-plan`, { method: "POST", body: JSON.stringify({ deliveryPlanId }) }),

  /** Supplier-wise figures for the dashboard, for a period and (admin only) one site. Warehouse Incharge / admin only. */
  getSupplierAnalytics: (range: { from?: string; to?: string }, warehouse?: string) => {
    const q = new URLSearchParams();
    if (range.from) q.set("from", range.from);
    if (range.to) q.set("to", range.to);
    if (warehouse) q.set("warehouse", warehouse);
    return request<SupplierAnalytics>(`/dashboard/suppliers${q.size ? `?${q}` : ""}`);
  },

  listTransfers: (warehouse?: string) => request<TransferRequest[]>(withWarehouse("/transfers", warehouse)),
  /** Where a BKT from `from` may go. Its own read: /api/masters shows a non-admin only their own warehouse. */
  transferDestinations: (from: string) => request<TransferDestination[]>(`/transfers/destinations?from=${encodeURIComponent(from)}`),
  createTransfer: (t: {
    transferDate: string; fromWarehouse: string; toWarehouse: string; remarks?: string; origin?: string;
    lines: TransferLinePayload[];
  }) => request<TransferRequest>("/transfers", { method: "POST", body: JSON.stringify(t) }),
  addTransferLines: (id: string, lines: TransferLinePayload[]) =>
    request<TransferRequest>(`/transfers/${encodeURIComponent(id)}/lines`, { method: "POST", body: JSON.stringify({ lines }) }),
  /** The SENDING warehouse sends the truck: one BKT is one truck, so the truck number is required. */
  dispatchTransfer: (id: string, p: DispatchPayload) =>
    request<TransferRequest>(`/transfers/${encodeURIComponent(id)}/dispatch`, { method: "POST", body: JSON.stringify(p) }),
  /** An Admin corrects a BKT once made (25 Nov 2026). Only what is sent changes; the server checks it as when first entered. */
  editTransfer: (id: string, p: TransferEditPayload) =>
    request<TransferRequest>(`/transfers/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(p) }),
  /** The DESTINATION warehouse records what actually arrived; the variance is worked out from it. */
  receiveTransfer: (id: string, p: ReceivePayload) =>
    request<TransferRequest>(`/transfers/${encodeURIComponent(id)}/receive`, { method: "POST", body: JSON.stringify(p) }),
  /** A truck from the Unit warehouse arrives: its reception starts, one record per lot on it, the same as a supplier truck's. */
  startTransferReceptions: (id: string) =>
    request<{ receiptIds: string[] }>(`/transfers/${encodeURIComponent(id)}/receptions`, { method: "POST" }),
  // Transfer lots: what a Unit warehouse makes out of its Bins to send (24 Nov 2026).
  listTransferLots: (warehouse?: string) => request<TransferLot[]>(withWarehouse("/transfer-lots", warehouse)),
  createTransferLot: (p: TransferLotPayload & { warehouse: string }) =>
    request<TransferLot>("/transfer-lots", { method: "POST", body: JSON.stringify(p) }),
  updateTransferLot: (id: number, p: Partial<TransferLotPayload>) =>
    request<TransferLot>(`/transfer-lots/${id}`, { method: "PATCH", body: JSON.stringify(p) }),
  weighTransferLot: (id: number, p: import("@anagroci/contract/domain/transferLot").LotWeighingDraft) =>
    request<TransferLot>(`/transfer-lots/${id}/weighing`, { method: "POST", body: JSON.stringify(p) }),
  /** Sends the lot's quality to the QFS team; any recorded on it is emptied. */
  sendTransferLotToQfs: (id: number) => request<TransferLot>(`/transfer-lots/${id}/send-to-qfs`, { method: "POST" }),
  deleteTransferLot: (id: number) => request<void>(`/transfer-lots/${id}`, { method: "DELETE" }),
  /** Bags of a lot not on a truck put back in a Bin of its warehouse. */
  putBackTransferLot: (id: number, p: { binCode: string; bags: string; date: string; netWeightKg: string }) =>
    request<unknown>(`/transfer-lots/${id}/put-back`, { method: "POST", body: JSON.stringify(p) }),
  /** An Admin undoes a put-back made by mistake. */
  undoPutBack: (id: number, returnId: number) => request<unknown>(`/transfer-lots/${id}/put-back/${returnId}`, { method: "DELETE" }),
  /** The next Lot numbers at a warehouse, to show before saving. Nothing is reserved. */
  previewLotNumbers: (warehouse: string, date: string, count: number) =>
    request<{ lotNos: string[] }>(`/lot-numbers/next?warehouse=${encodeURIComponent(warehouse)}&date=${encodeURIComponent(date)}&count=${count}`),
  /** A new Bin in a store; refuses a duplicate or a bad code with a plain reason. */
  createBin: (code: string, warehouseName: string) => request<unknown>("/masters/bins", { method: "POST", body: JSON.stringify({ code, warehouseName }) }),
  /** Admin: which warehouse a Bin is in — for the bins imported with none. */
  setBinWarehouse: (code: string, warehouseName: string) =>
    request<unknown>(`/masters/bins/${encodeURIComponent(code)}`, { method: "PATCH", body: JSON.stringify({ warehouseName }) }),
  createOrigin: (name: string) => request<unknown>("/masters/origins", { method: "POST", body: JSON.stringify({ name }) }),

  /** `warehouse` scopes to a site via the backend's resolveSite() (site name -> itself + its
   * stores + aliases) — see backend/src/domain/site.ts. Omitted = every site, unfiltered. */
  dryingJobs: (warehouse?: string) => request<DryingJob[]>(withWarehouse("/drying-jobs", warehouse)),
  receiptLinks: (id: string) => request<ReceiptLinks>(`/receipts/${encodeURIComponent(id)}/links`),
  /** The truck's CCA fiche: its details, what was read off it, and what that offers the Verify supplier documents step. */
  fiche: (id: string) => request<FicheView>(`/receipts/${encodeURIComponent(id)}/fiche`),
  uploadFiche: postFicheFile,
  rereadFiche: (id: string) => request<FicheView>(`/receipts/${encodeURIComponent(id)}/fiche/read`, { method: "POST" }),
  /** For an <img>/<a>: same-origin, so the session cookie goes with it. `v` changes per upload so a replaced fiche isn't served from cache. */
  ficheFileUrl: (id: string, v: string) => `${BASE}/receipts/${encodeURIComponent(id)}/fiche/file?v=${encodeURIComponent(v)}`,
  /** Where else this FICHE is recorded: other trucks and BKT fiches, for the warning beside the field. */
  ficheUses: (id: string, number: string) => request<FicheNumberUse[]>(`/receipts/${encodeURIComponent(id)}/fiche-uses?number=${encodeURIComponent(number)}`),
  /** A BKT's source / reference fiche and its new transfer fiche, with where else each one's number is recorded. */
  transferDocuments: (id: string) => request<TransferDocumentsView>(`/transfers/${encodeURIComponent(id)}/documents`),
  uploadTransferDocument: postTransferDocument,
  rereadTransferDocument: (id: string, kind: TransferDocumentKind) => request<TransferDocumentsView>(`/transfers/${encodeURIComponent(id)}/documents/${kind}/read`, { method: "POST" }),
  /** The fiche's number typed by hand; refused when it is a duplicate. */
  saveTransferFicheNumber: (id: string, kind: TransferDocumentKind, number: string) =>
    request<TransferDocumentsView>(`/transfers/${encodeURIComponent(id)}/documents/${kind}/number`, { method: "PUT", body: JSON.stringify({ number }) }),
  /** Where else a fiche number being typed is recorded. */
  transferFicheUses: (id: string, kind: TransferDocumentKind, number: string) => request<FicheNumberUse[]>(`/transfers/${encodeURIComponent(id)}/documents/${kind}/uses?number=${encodeURIComponent(number)}`),
  transferDocumentFileUrl: (id: string, kind: TransferDocumentKind, v: string) => `${BASE}/transfers/${encodeURIComponent(id)}/documents/${kind}/file?v=${encodeURIComponent(v)}`,
  listDownstreamStatus: (warehouse?: string) =>
    request<DownstreamStatus[]>(withWarehouse("/receipts/downstream", warehouse)),

  /** Site-scoped read of one ledger's rows — used when a jute page's own site filter is active
   * (see WarehouseStockPage/WarehouseTransfersPage); the unfiltered TrackingApi.ledgerEntries stays
   * the default, zero-latency view. Ledger 4 rows can match on EITHER side of a transfer (source or
   * destination warehouse), which only the backend can resolve — not reproducible client-side from
   * the flat LedgerRow shape alone. */
  listLedgerEntries: (ledgerId: string, warehouse?: string) =>
    request<LedgerRow[]>(withWarehouse(`/jute-ledgers/${encodeURIComponent(ledgerId)}/entries`, warehouse)),

  /** CHARGEMENT-derived unit dispatch lines (see backend/src/services/warehouseDispatches.ts) —
   * read-only, powers pages/warehouse/DispatchesPage.tsx (linked from Reception's Downstream chips
   * and a receipt's "Linked records" card, not a sidebar item — see config/nav.ts's own comment on
   * why). */
  listWarehouseDispatches: (warehouse?: string) =>
    request<WarehouseDispatchLine[]>(withWarehouse("/warehouse-dispatches", warehouse)),

  /** Drying Batch (consolidated, both sites) — read-only, the Drying page's primary source. */
  /** The Dashboard's closing balance of RCN (14 Dec 2026): one warehouse, or every one for an Admin when none is named. */
  rcnClosingStock: (warehouse?: string) =>
    request<import("@anagroci/contract/domain/rcnClosingStock").RcnClosingStockView>(withWarehouse("/rcn-closing-stock", warehouse)),
  listDryingBatches: (warehouse?: string) =>
    request<DryingBatch[]>(withWarehouse("/drying-batches", warehouse)),
  /** Drying & Sorting Report (Bouaké detail) — read-only, the Drying page's secondary source. */
  listDryingSortingReports: (warehouse?: string) =>
    request<DryingSortingReport[]>(withWarehouse("/drying-sorting-reports", warehouse)),
  /** Issued to Production Section — read-only, no site scoping (the table has no site column at
   * all — see services/issuedToProduction.ts). Powers pages/warehouse/IssuedToProductionPage.tsx. */
  listIssuedToProduction: () => request<IssuedToProductionRow[]>("/issued-to-production"),
  /** Warehouse activity Ledger — read-only, no site scoping (same reason as above). Powers
   * pages/jute/WarehouseActivityLedgerPage.tsx. */
  /** Records an "other warehouse activity" (stacking, triage, ...) in one of the fixed categories. */
  createActivityEntry: (body: Record<string, unknown>) => request<WarehouseActivityLedgerEntry>("/warehouse-activity-ledger", { method: "POST", body: JSON.stringify(body) }),
  listWarehouseActivityLedger: () => request<WarehouseActivityLedgerEntry[]>("/warehouse-activity-ledger"),
  listOpeningBalances: (warehouse?: string) => request<OpeningBalanceRow[]>(withWarehouse("/jute-opening-balances", warehouse)),
  setOpeningBalance: (body: Record<string, unknown>) => request<OpeningBalanceRow>("/jute-opening-balances", { method: "PUT", body: JSON.stringify(body) }),
  listVendorReceipts: (warehouse?: string) => request<VendorReceiptRow[]>(withWarehouse("/jute-vendor-receipts", warehouse)),
  createVendorReceipt: (body: Record<string, unknown>) => request<VendorReceiptRow>("/jute-vendor-receipts", { method: "POST", body: JSON.stringify(body) }),
  listEmptyBagReceipts: (warehouse?: string) => request<EmptyBagReceiptRow[]>(withWarehouse("/jute-empty-bag-receipts", warehouse)),
  /** Every warehouse empty bags can come from — including ones outside the viewer's own masters list. */
  listEmptyBagSources: () => request<string[]>("/jute-empty-bag-receipts/sources"),
  createEmptyBagReceipt: (body: Record<string, unknown>) => request<EmptyBagReceiptRow>("/jute-empty-bag-receipts", { method: "POST", body: JSON.stringify(body) }),
  /** WarehouseDischarge — the raw rows behind both DISCHARGEMENT and Warehouse Receiving, shown on
   * Lots & Bins alongside the derived Receipt.stageData view that page already had. */
  listWarehouseDischarges: (warehouse?: string) =>
    request<WarehouseDischargeRow[]>(withWarehouse("/warehouse-discharges", warehouse)),
  dashboard: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const s = q.toString();
    return request<Record<string, unknown>>(`/dashboard${s ? `?${s}` : ""}`);
  },
  dataQuality: () => request<{ generatedAt: string; checks: unknown[] }>("/data-quality"),

  // ── The ANAGROCI workbook: ONE .xlsx in our own table format, for both Export and Upload. ────────
  workbookInfo: (warehouse: string) =>
    request<WorkbookInfo>(`/workbook/info?warehouse=${encodeURIComponent(warehouse)}`),

  /** Downloads the workbook (or, with `blank`, the headers-only template). Returns the file for the
   * caller to save rather than pointing a link at the URL, so a 401/403 shows as a message instead
   * of JSON in a new tab. */
  downloadWorkbook: (warehouse: string, opts: { from?: string; to?: string; blank?: boolean } = {}) => {
    const q = new URLSearchParams({ warehouse });
    // Inclusive, either end optional — the backend validates and reports what it left out.
    if (opts.from) q.set("from", opts.from);
    if (opts.to) q.set("to", opts.to);
    return fetchWorkbookFile(`/workbook${opts.blank ? "/template" : ""}?${q}`);
  },

  previewWorkbook: (file: File, warehouse: string) => postWorkbookFile("/workbook/preview", file, warehouse),

  commitWorkbook: (token: string) =>
    request<WorkbookCommitResult>(`/workbook/${encodeURIComponent(token)}/commit`, { method: "POST" }),

  // ── The production workbook: Batch & Intake as one .xlsx, the same three steps as the one above. ──
  productionWorkbookInfo: () => request<WorkbookInfo>(prod("/production/workbook/info")),
  downloadProductionWorkbook: (opts: { from?: string; to?: string; blank?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (opts.blank) q.set("blank", "1");
    if (opts.from) q.set("from", opts.from);
    if (opts.to) q.set("to", opts.to);
    return fetchWorkbookFile(prod(`/production/workbook${q.size ? `?${q}` : ""}`));
  },
  /** One or more files: our own download, or the floor's own Excel files as they are, recognised by their headings. */
  /** The warehouse's own Transfer to Production Report: its bins sent, its loads and their issue (10 Dec 2026). */
  previewTransferReport: (file: File) => postWorkbookFile("/production/transfer-report/preview", file, productionFactory),
  commitTransferReport: (token: string) =>
    request<WorkbookCommitResult>(`/production/transfer-report/${encodeURIComponent(token)}/commit`, { method: "POST" }),
  previewProductionWorkbook: (files: File[]) => postWorkbookFile("/production/workbook/preview", files, productionFactory),
  commitProductionWorkbook: (token: string) =>
    request<WorkbookCommitResult>(`/production/workbook/${encodeURIComponent(token)}/commit`, { method: "POST" }),
  /** A run's Cooking page: the client's cooker log (file 17) previewed, then applied; its cooking report (file 6) out. */
  previewCookerLog: (batchCode: string, file: File) => postWorkbookFile<CookerLogPreview>(`/production/batches/${encodeURIComponent(batchCode)}/cooker-log/preview`, file, productionFactory),
  commitCookerLog: (token: string) => request<{ newLots: number; newLoads: number; finishedLots: number }>(`/production/cooker-log/${encodeURIComponent(token)}/commit`, { method: "POST" }),
  downloadCookingReport: (batchCode: string) => fetchWorkbookFile(prod(`/production/batches/${encodeURIComponent(batchCode)}/cooking-report`)),
  /** Who uploaded which production workbook, when, and what it added and changed, newest first. */
  listProductionWorkbookUploads: () => request<ProductionWorkbookUpload[]>(prod("/production/workbook/uploads")),

  // ── Production Phase 0: batches (client's "Phase 1 — Batch & Intake" doc). ──
  listBatchBins: () => request<AvailableBin[]>(prod("/production/batch-bins")),
  /** Earlier years' RCN the factory may still use, and what was moved here. Each write answers with the new state. */
  carryForward: () => request<CarryForwardView>(prod("/production/carry-forward")),
  carryStock: (d: YearCarryDraft) => request<CarryForwardView>(prod("/production/carry-forward"), { method: "POST", body: JSON.stringify(d) }),
  undoCarry: (id: number) => request<CarryForwardView>(prod(`/production/carry-forward/${id}`), { method: "DELETE" }),
  listBatches: () => request<BatchSummary[]>(prod("/production/batches")),
  getBatch: (code: string) => request<BatchDetail>(prod(`/production/batches/${encodeURIComponent(code)}`)),
  /** Start a production run: its bins, and optionally the loads already brought from them, saved together or not at all. */
  createBatch: (b: { code?: string; startDate: string; proposedBy?: string; bins: string[]; loads?: { date: string; btmNo: string; binCode: string }[] }) =>
    request<BatchDetail>(prod("/production/batches"), { method: "POST", body: JSON.stringify(b) }),
  binBatch: (binCode: string) => request<{ batch: { batchCode: string; plannedKg: number } | null }>(`/production/bin-batch/${encodeURIComponent(binCode)}`),

  // ── Production Phase 1, step 1: RCN Receipts. ──
  listRcnReceipts: (batchCode?: string) =>
    request<RcnReceipt[]>(prod(`/production/rcn-receipts${batchCode ? `?batch=${encodeURIComponent(batchCode)}` : ""}`)),
  createRcnReceipt: (r: RcnReceiptInput) => request<RcnReceipt>(prod("/production/rcn-receipts"), { method: "POST", body: JSON.stringify(r) }),
  setRcnCropYear: (receiptId: string, cropYear: string) =>
    request<RcnReceipt>(prod(`/production/rcn-receipts/${encodeURIComponent(receiptId)}/crop-year`), { method: "PUT", body: JSON.stringify({ cropYear }) }),
  saveRcnIssue: (receiptId: string, issue: RcnIssueInput) =>
    request<RcnReceipt>(prod(`/production/rcn-receipts/${encodeURIComponent(receiptId)}/issue`), { method: "PUT", body: JSON.stringify(issue) }),
  submitMoistureCheck: (receiptId: string, c: MoistureCheckInput) =>
    request<RcnReceipt>(prod(`/production/rcn-receipts/${encodeURIComponent(receiptId)}/moisture-checks`), { method: "POST", body: JSON.stringify(c) }),
  approveMoistureCheck: (checkId: number) => request<RcnReceipt>(prod(`/production/moisture-checks/${checkId}/approve`), { method: "POST" }),
  rejectMoistureCheck: (checkId: number, reason: string) =>
    request<RcnReceipt>(prod(`/production/moisture-checks/${checkId}/reject`), { method: "POST", body: JSON.stringify({ reason }) }),
  // ── Production Phase 1, steps 3–4: weighing. ──
  addRcnPallet: (receiptId: string, p: RcnPalletInput) =>
    request<RcnReceipt>(prod(`/production/rcn-receipts/${encodeURIComponent(receiptId)}/pallets`), { method: "POST", body: JSON.stringify(p) }),
  updateRcnPallet: (palletId: number, p: RcnPalletInput) => request<RcnReceipt>(prod(`/production/rcn-pallets/${palletId}`), { method: "PUT", body: JSON.stringify(p) }),
  deleteRcnPallet: (palletId: number) => request<RcnReceipt>(prod(`/production/rcn-pallets/${palletId}`), { method: "DELETE" }),
  /** A run's production bins (1 Dec 2026): each day's day-end weights per production bin, each bin's stock, its take-outs. */
  getBinStockReport: () => request<BinStockReport>(prod("/production/bin-stock")),
  getProductionBins: (batchCode: string) => request<ProductionBinsView>(prod(`/production/batches/${encodeURIComponent(batchCode)}/production-bins`)),
  /** What production weighed at day end, for the warehouse team to read. */
  getDayEndSummary: (batchCode: string) => request<DayEndSummary>(prod(`/production/batches/${encodeURIComponent(batchCode)}/day-ends`)),
  saveDayEnd: (batchCode: string, d: DayEndInput) =>
    request<ProductionBinsView>(prod(`/production/batches/${encodeURIComponent(batchCode)}/day-ends`), { method: "PUT", body: JSON.stringify(d) }),
  addTakeOut: (batchCode: string, t: TakeOutInput) =>
    request<ProductionBinsView>(prod(`/production/batches/${encodeURIComponent(batchCode)}/take-outs`), { method: "POST", body: JSON.stringify(t) }),
  deleteTakeOut: (id: number) => request<ProductionBinsView>(prod(`/production/take-outs/${id}`), { method: "DELETE" }),
  /** The factory's list of production bins (8 Dec 2026), and adding one to it; each returns the list. */
  listFactoryBins: () => request<string[]>(prod("/production/factory-bins")),
  addFactoryBin: (code: string) => request<string[]>(prod("/production/factory-bins"), { method: "POST", body: JSON.stringify({ code }) }),
  /** What waits for the caller's decision in production (approve a check). */
  listProductionApprovals: () => request<ProductionApproval[]>(prod("/production/approvals")),

  // ── Production Phase 2: calibration (the silos as one total, QC-2, manual re-sizing). A load's final weight is its calibration. ──
  getBatchCalibration: (code: string) => request<BatchCalibration>(prod(`/production/batches/${encodeURIComponent(code)}/calibration`)),
  getSiloStockReport: () => request<SiloStockReport>(prod("/production/silo-stock")),
  getTraceability: () => request<TraceabilityData>(prod("/production/traceability")),
  getByProducts: () => request<ByProductsView>(prod("/production/by-products")),
  getCoolingStockReport: () => request<CoolingStockReport>(prod("/production/cooling-stock")),
  submitSizingCheck: (c: SizingCheckInput) => request<SizingCheck>(prod("/production/sizing-checks"), { method: "POST", body: JSON.stringify(c) }),
  approveSizingCheck: (checkId: number) => request<SizingCheck>(prod(`/production/sizing-checks/${checkId}/approve`), { method: "POST" }),
  rejectSizingCheck: (checkId: number, reason: string) =>
    request<SizingCheck>(prod(`/production/sizing-checks/${checkId}/reject`), { method: "POST", body: JSON.stringify({ reason }) }),
  // ── Production Phases 3–4: Lots, by-products and the boiler. ──
  getBatchLots: (code: string) => request<BatchLots>(prod(`/production/batches/${encodeURIComponent(code)}/lots`)),
  startFactoryLot: (r: CookRunInput) => request<LotView>(prod("/production/factory-lots"), { method: "POST", body: JSON.stringify(r) }),
  updateFactoryLot: (code: string, p: LotPatch) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}`), { method: "PATCH", body: JSON.stringify(p) }),
  updateCookRun: (id: number, p: CookRunPatch) => request<LotView>(prod(`/production/lot-cook-runs/${id}`), { method: "PATCH", body: JSON.stringify(p) }),
  deleteCookRun: (id: number) => request<void>(prod(`/production/lot-cook-runs/${id}`), { method: "DELETE" }),
  /** Cooking finished: the server takes the time from the Lot's last cooker load's Stop. */
  moveLotToCooling: (code: string) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}/cooling`), { method: "POST", body: "{}" }),
  reopenLotCooking: (code: string) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}/cooling`), { method: "DELETE" }),
  addLotEntry: (code: string, e: LotEntryInput) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}/entries`), { method: "POST", body: JSON.stringify(e) }),
  approveLotEntry: (id: number) => request<LotView>(prod(`/production/lot-entries/${id}/approve`), { method: "POST" }),
  rejectLotEntry: (id: number, reason: string) => request<LotView>(prod(`/production/lot-entries/${id}/reject`), { method: "POST", body: JSON.stringify({ reason }) }),
  approveAllLotEntries: (code: string, kind: string) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}/entries/approve-all`), { method: "POST", body: JSON.stringify({ kind }) }),
  finishLotEntry: (id: number, values: Record<string, string>) => request<LotView>(prod(`/production/lot-entries/${id}/finish`), { method: "POST", body: JSON.stringify({ values }) }),
  addMachinePeelingDay: (input: MachinePeelingInput) => request<{ ok: true }>(prod("/production/machine-peeling-days"), { method: "POST", body: JSON.stringify(input) }),
  updateMachinePeelingDay: (id: number, input: MachinePeelingInput) => request<{ ok: true }>(prod(`/production/machine-peeling-days/${id}`), { method: "PUT", body: JSON.stringify(input) }),
  deleteMachinePeelingDay: (id: number) => request<void>(prod(`/production/machine-peeling-days/${id}`), { method: "DELETE" }),
  getPacking: () => request<PackingData>(prod("/production/packing")),
  addPackedLine: (input: PackingInput) => request<{ ok: true }>(prod("/production/packed-lines"), { method: "POST", body: JSON.stringify(input) }),
  deletePackedLine: (id: number) => request<void>(prod(`/production/packed-lines/${id}`), { method: "DELETE" }),
  addPackedOut: (input: PackedOutInput) => request<{ ok: true }>(prod("/production/packed-outs"), { method: "POST", body: JSON.stringify(input) }),
  deletePackedOut: (id: number) => request<void>(prod(`/production/packed-outs/${id}`), { method: "DELETE" }),
  addPeelingDay: (input: PeelingDayInput) => request<{ ok: true }>(prod("/production/peeling-days"), { method: "POST", body: JSON.stringify(input) }),
  deletePeelingDay: (id: number) => request<void>(prod(`/production/peeling-days/${id}`), { method: "DELETE" }),
  deleteLotEntry: (id: number) => request<void>(prod(`/production/lot-entries/${id}`), { method: "DELETE" }),
  addShellingDay: (code: string, d: ShellingDayInput) => request<LotView>(prod(`/production/factory-lots/${encodeURIComponent(code)}/shelling-days`), { method: "POST", body: JSON.stringify(d) }),
  deleteShellingDay: (id: number) => request<void>(prod(`/production/shelling-days/${id}`), { method: "DELETE" }),
  addTruck: (t: TruckInput) => request<TruckView>(prod("/production/trucks"), { method: "POST", body: JSON.stringify(t) }),
  updateTruck: (id: number, t: TruckInput) => request<TruckView>(prod(`/production/trucks/${id}`), { method: "PUT", body: JSON.stringify(t) }),
  deleteTruck: (id: number) => request<void>(prod(`/production/trucks/${id}`), { method: "DELETE" }),
  addBoilerReading: (b: BoilerInput) => request<BoilerReadingView>(prod("/production/boiler"), { method: "POST", body: JSON.stringify(b) }),
  deleteBoilerReading: (id: number) => request<void>(prod(`/production/boiler/${id}`), { method: "DELETE" }),
  addManualCalibration: (checkId: number, m: ManualCalibrationInput) =>
    request<SizingCheck>(prod(`/production/sizing-checks/${checkId}/manual-calibrations`), { method: "POST", body: JSON.stringify(m) }),

  // ── Production — its own capability, not part of TrackingApi (see repository/api.ts's header:
  // same reasoning as dryingJobs/receiptLinks — a new hook, not a reshaped context). ─────────────
  listBtmIntakes: () => request<BtmIntake[]>("/production/btm"),
  getBtmIntake: (btmNo: string) => request<BtmIntakeDetail>(`/production/btm/${encodeURIComponent(btmNo)}`),
  addBtmRow: async (btmNo: string, kind: "receipt-lines" | "quality" | "calibration", binNo: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/btm/${encodeURIComponent(btmNo)}/${kind}`, {
      method: "POST", body: JSON.stringify({ binNo, fields }),
    })),

  listProductionBins: () => request<ProductionBinSummary[]>("/production/bins"),
  getProductionBin: (binNo: string) => request<ProductionBinDetail>(`/production/bins/${encodeURIComponent(binNo)}`),
  getBinPhaseProgress: (binNo: string) => request<BinPhaseStep[]>(`/production/bins/${encodeURIComponent(binNo)}/phase-progress`),

  listLots: () => request<ProductionLot[]>("/production/lots"),
  getLot: (lotNo: string) => request<LotDetail>(`/production/lots/${encodeURIComponent(lotNo)}`),
  cookLot: async (lotNo: string, binNo: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/lots/${encodeURIComponent(lotNo)}/cooking`, {
      method: "POST", body: JSON.stringify({ binNo, fields }),
    })),
  addLotRow: async (lotNo: string, kind: "shelling" | "borma" | "packing", fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/lots/${encodeURIComponent(lotNo)}/${kind}`, {
      method: "POST", body: JSON.stringify({ fields }),
    })),

  // Generic per-table access — covers every production table beyond the named endpoints above
  // (see backend/src/routes/production.ts's "Generic per-table access" section).
  listBtmTableRows: (btmNo: string, tableId: string) =>
    request<Record<string, unknown>[]>(`/production/btm/${encodeURIComponent(btmNo)}/tables/${encodeURIComponent(tableId)}`),
  addBtmTableRow: async (btmNo: string, tableId: string, binNo: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/btm/${encodeURIComponent(btmNo)}/tables/${encodeURIComponent(tableId)}`, {
      method: "POST", body: JSON.stringify({ binNo, fields }),
    })),
  listLotTableRows: (lotNo: string, tableId: string) =>
    request<Record<string, unknown>[]>(`/production/lots/${encodeURIComponent(lotNo)}/tables/${encodeURIComponent(tableId)}`),
  addLotTableRow: async (lotNo: string, tableId: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/lots/${encodeURIComponent(lotNo)}/tables/${encodeURIComponent(tableId)}`, {
      method: "POST", body: JSON.stringify({ fields }),
    })),
  listBinTableRows: (binNo: string, tableId: string, limit?: number) =>
    request<Record<string, unknown>[]>(`/production/bins/${encodeURIComponent(binNo)}/tables/${encodeURIComponent(tableId)}${limit ? `?limit=${limit}` : ""}`),
  addBinTableRow: async (binNo: string, tableId: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/bins/${encodeURIComponent(binNo)}/tables/${encodeURIComponent(tableId)}`, {
      method: "POST", body: JSON.stringify({ fields }),
    })),
  listStandaloneTable: (tableId: string, limit?: number) =>
    request<Record<string, unknown>[]>(`/production/standalone/${encodeURIComponent(tableId)}${limit ? `?limit=${limit}` : ""}`),
  addStandaloneRow: async (tableId: string, fields: Record<string, string>) =>
    unwrap(await request<Written<unknown>>(`/production/standalone/${encodeURIComponent(tableId)}`, {
      method: "POST", body: JSON.stringify({ fields }),
    })),
};

export interface BtmIntake {
  btmNo: string;
  binNo: string;
  source: string | null;
  createdAt: string;
}

export interface BtmIntakeDetail extends BtmIntake {
  tables: Record<string, boolean>;
  status: string;
}

export interface ProductionBinSummary {
  binNo: string;
  source: string | null;
  btmCount: number;
  lotCount: number;
}

export interface ProductionLot {
  lotNo: string;
  binNo: string;
  source: string | null;
  createdAt: string;
}

export interface BinStockRow {
  binNo: string;
  date: string;
  qty_in: string;
  qty_out: string;
  movement_type: string;
  running_balance: string;
}

export interface ProductionBinDetail extends ProductionBinSummary {
  btmIntakes: BtmIntake[];
  lots: ProductionLot[];
  stock: BinStockRow[];
  silo: unknown[];
}

export interface BinPhaseStep {
  tableId: string;
  label: string;
  phase: string;
  kind: "aggregate" | "direct";
  doneCount: number;
  totalCount: number;
}

export interface LotDetail extends ProductionLot {
  tables: Record<string, boolean>;
  status: string;
}

export interface WorkbookSheetInfo {
  name: string;
  /** Master data (suppliers, bins, …): always complete, never date-filtered. */
  master: boolean;
  /** The date a from/to range filters this sheet on, or null when it isn't date-filterable. */
  dateLabel: string | null;
}
export interface WorkbookInfo {
  warehouse: string;
  type: "UNIT" | "CENTRAL";
  sheets: WorkbookSheetInfo[];
  /** Production only: the client's own files, stage by stage; `madeFrom` set on a report the app works out itself. */
  files?: { no: string; name: string; stage: string; madeFrom?: string }[];
}

export interface WorkbookRowError { row: number; column?: string; message: string }
export interface WorkbookSample { row: number; key: string; changes: { column: string; from: string; to: string }[] }
export interface WorkbookSheetPlan {
  name: string;
  rows: number;
  created: number;
  changed: number;
  unchanged: number;
  /** Production only: rows for something the app doesn't have yet (a bin not sent, a Lot not started), left for later. */
  waiting?: number;
  /** Those rows by reason, with the first few bins / loads / Lots named and how many more there are. */
  waitingFor?: { kind: WaitKind; rows: number; items: string[]; more: number }[];
  errorCount: number;
  /** Every one; `errorCount` is their number. */
  errors: WorkbookRowError[];
  /** Soft problems: the upload still goes through and they are saved on each truck. Every one. */
  warningCount: number;
  warnings: (WorkbookRowError & { severity: "warning" | "info" })[];
  samples: WorkbookSample[];
}
/** What the supplier form sends: any register field, plus the code and status. */
export type SupplierInput = import("@anagroci/contract/domain/supplierProfile").SupplierProfileValues & {
  code?: string;
  status?: import("@anagroci/contract/domain/supplierProfile").SupplierStatus;
  statusReason?: string | null;
};

/** A drying quality reading as the form sends it: moisture, nut count, the cut-test grams and a typed KOR (used only without grams). */
export type DryingQualityPayload<P extends string> = Partial<Record<`${P}${"Moisture" | "NutCount" | "Kor" | "GoodKernelG" | "ImmatureG" | "SpottedG" | "RejectionG" | "VoidG" | "OilG" | "ShellG"}`, string>>;
export type DryingStartPayload = DryingQualityPayload<"input"> & {
  route: "direct" | "indirect"; date?: string; sourceBin?: string; destinationBin?: string; dryType: string;
  issuedBags?: string; issuedNetKg: string;
  /** The live quality request the form opened with: what the QFS Officer sent goes to Approvals once the round starts. */
  qualityRequestId?: number;
};
export interface DryingReturnPayload { receivedBags?: string; receivedNetKg: string; destinationBin?: string }
/** "pass": into its new Bin. "redry": back out as the next round. "production": straight to production, no new Bin. */
export type DryingCheckPayload = DryingQualityPayload<"output"> & { decision: "pass" | "redry" | "production"; destinationBin?: string; btmNo?: string };
/** Drying from a Bin: the Bin is in the URL, so there is no route or source bin to send. */
export type BinDryingStartPayload = Omit<DryingStartPayload, "route" | "sourceBin">;

/** A BKT line: a piece of a transfer lot (how a truck is loaded since 24 Nov 2026) or, on older BKTs, a Bin or a Lot. */
export interface TransferLinePayload { transferLotId?: number; receiptId?: string; binCode?: string; bags?: number | string | null; netWeightKg?: number | string | null }

/** A lot made out of Bins: the bags from each. Blank lotNo: the server issues the next one. */
export interface TransferLotPayload { lotDate: string; lotNo?: string; remarks?: string; bins: { binCode: string; bags: string }[] }


/** One Bin of a warehouse on the Warehouse activities list (backend services/bins.ts). */
export interface SiteBinSummary {
  binCode: string;
  /** The Bin's warehouse in Masters › Bins; null for a Bin with no warehouse. */
  store: string | null;
  kg: number;
  lotCount: number;
  lotsWithoutKg: number;
}

/** What an Admin may correct on a BKT (backend services/transferEdits.ts); anything left out stays as it is. */
export interface TransferEditPayload {
  transferDate?: string;
  remarks?: string;
  origin?: string;
  truckNo?: string;
  transporter?: string;
  driver?: string;
  driverPhone?: string;
  dispatchedGrossKg?: string;
  dispatchWhReceiptNo?: string;
  lines?: { lineId: number; bags?: string; netWeightKg?: string; moisture?: string; kor?: string; nutCount?: string }[];
  removeLines?: number[];
}

/** One Bin with what was done to it. */
export interface SiteBinDetail {
  binCode: string;
  store: string | null;
  kg: number;
  issuedKg: number;
  lots: import("@anagroci/contract/domain/productionBatch").LotInBin[];
  movements: import("@anagroci/contract/domain/productionBatch").BinMovement[];
  /** RCN moved from or to another Bin of the warehouse, most recent first. */
  moves: import("@anagroci/contract/domain/binMove").BinMove[];
  /** "Does this Bin need drying?", null until someone answers (25 Nov 2026). */
  dryingDecision: import("@anagroci/contract/domain/warehouseActivityStages").BinDryingDecision | null;
  /** Everything ever put in or taken out, most recent first (contract warehouseBinStock). */
  history: import("@anagroci/contract/domain/productionBatch").BinHistoryEntry[];
  dryings: LinkedDryingBatchRow[];
  activities: (WarehouseActivityLedgerEntry & { recordedBy: string | null })[];
  /** Its own Other warehouse activities and Activity ledger entries, most recent first. */
  entries: Record<import("@anagroci/contract/domain/warehouseActivityStages").BinStageId, BinActivityEntryView[]>;
}

export type BinActivityEntryView = import("@anagroci/contract/domain/warehouseActivityStages").BinActivityEntryView;

export interface WorkbookPreview {
  token: string;
  filename: string;
  warehouse: string;
  type: "UNIT" | "CENTRAL";
  /** Rows of the file are dated in another year than the portal on screen: what to say before saving. */
  yearWarning: string | null;
  sheets: WorkbookSheetPlan[];
  notices: string[];
  /** Production only: fine print to check against the paper (sheets not read, empty rows, each load's totals). */
  details?: string[];
  errorCount: number;
  warningCount: number;
  totalCreated: number;
  totalChanged: number;
}
/** Why a production row waits: a bin not sent, a load (BTM) not recorded, a Lot not started, no run yet. */
export type WaitKind = "bin" | "load" | "lot" | "run";
/** What the cooker log file would do (backend services/production/cookerLogUpload.ts), Lot by Lot. */
export interface CookerLogLot {
  code: string;
  bin: string;
  date: string;
  loads: number;
  newLoads: number;
  sizes: Partial<Record<SiloSize, number>>;
  totalKg: number;
  outcome: "new" | "adds" | "unchanged" | "skipped" | "refused";
  reason?: string;
  finishedAt?: string;
}
export interface CookerLogPreview {
  token: string;
  filename: string;
  yearWarning: string | null;
  sheet: string | null;
  rows: number;
  newLots: number;
  newLoads: number;
  finishedLots: number;
  unchangedLoads: number;
  skippedLoads: number;
  lots: CookerLogLot[];
  errorCount: number;
  errors: { row: number; column?: string; message: string }[];
  warningCount: number;
  warnings: { row: number; message: string }[];
  notices: string[];
}

/** One applied production workbook upload (backend services/productionWorkbook.ts listProductionWorkbookUploads). */
export interface ProductionWorkbookUpload {
  id: number;
  filename: string;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByRole: string;
  created: number;
  updated: number;
  tabs: { name: string; created: number; updated: number }[];
}

export interface WorkbookCommitResult {
  applied: { name: string; created: number; updated: number }[];
  totalCreated: number;
  totalUpdated: number;
  /** Rows left out for a problem, when the upload saves the rest (the warehouse's transfer report). */
  skipped?: number;
}

/** Cross-referenced by the receipt's own Lot Number — see backend/src/services/receiptLinks.ts's
 * header for the accuracy tradeoff this accepts: each warehouse runs its own 1..N lot sequence, so
 * most Lot matches are a coincidental collision, not the same physical batch (measured: only 5 of
 * 365 lot-matched transfers and 0 of 40 lot-matched drying rows also share the receipt's FICHE). */
export interface LinkedDryingJob {
  id: string;
  date: string;
  warehouse: string;
  bin: string;
  lotNo: string;
  status: string;
  dryType: string;
  /** Whether this row's FICHE also matches the receipt's own (ReceiptLinks.fiche) — true means a
   * genuinely-confirmed match; false (the norm) means the Lot match is likely coincidental. */
  ficheAgrees: boolean;
  destination: string;
}

export interface LinkedTransfer {
  sn: number;
  receivedDate: string | null;
  lotNo: string | null;
  binNo: string | null;
  truckRegistration: string | null;
  bagsReceived: number | null;
  bagsDispatched: number | null;
  netWeightDispatched: number | null;
  idTransfer: string | null;
  sourceWarehouse: string;
  destinationWarehouse: string | null;
  ficheAgrees: boolean;
}

export interface LinkedBtmIntake {
  btmNo: string;
  binNo: string;
}

/** CHARGEMENT dispatch line matched on this receipt's own FICHE directly — every row here is a
 * confirmed match (no `ficheAgrees`), unlike the Lot-joined arrays above. */
export interface LinkedDispatch {
  id: string;
  chargeDate: string | null;
  warehouseSite: string | null;
  bin: string | null;
  truckNo: string | null;
  totalBags: number | null;
  vyogeNumber: string | null;
  transporter: string | null;
  driver: string | null;
  netWeight: number | null;
}

/** WarehouseDischarge row sharing this receipt's Lot Number — includes both the unit-warehouse row
 * that assigned the Lot and, when one exists, the central "Warehouse Receiving" row for the same
 * Lot at the other site. */
export interface LinkedWarehouseReceiving {
  id: string;
  sn: number;
  warehouseSite: string;
  lotNo: string;
  arrivalDate: string | null;
  totalRecd: number | null;
  truckNo: string | null;
  netWeight: number | null;
  ficheAgrees: boolean;
}

/** DryingBatch row sharing this receipt's Lot Number — the replacement drying source (see
 * repository's DryingBatch type below); kept separate from `dryingJobs` since the two are known to
 * disagree (drying_batch_vs_drying_job_drift). */
export interface LinkedDryingBatchRow {
  id: string;
  sn: number;
  dryingDate: string | null;
  warehouseSite: string | null;
  status: string | null;
  dryType: string | null;
  sourceBinNo: string | null;
  destinationBinNo: string | null;
  destinationRaw: string | null;
  inputBags: number | null;
  outputBags: number | null;
  inputMoisturePct: number | null;
  outputMoisturePct: number | null;
  inputKor: number | null;
  outputKor: number | null;
  issuedNetWeightKg: number | null;
  receivedNetWeightKg: number | null;
  dryingLossKg: number | null;
  remarks: string | null;
  ficheAgrees: boolean;
  /** Sun drying done in the app (Oct 2026): the round (1, 2 …), the first round it continues, and "entered" vs "imported". */
  round: number | null;
  firstBatchId: string | null;
  source: string | null;
  issuedBags: number | null;
  receivedBags: number | null;
  inputNutCount: number | null;
  outputNutCount: number | null;
  /** The drying sample's cut test before and after the round, in grams of a 1000 g sample. */
  inputGrams: DryingCutGrams | null;
  outputGrams: DryingCutGrams | null;
  dryingLossPct: number | null;
  moistureLossPct: number | null;
  returnedAt: string | null;
  checkedAt: string | null;
  startedBy: string | null;
  returnedBy: string | null;
  checkedBy: string | null;
  /** The BTM a drying sent straight to production went on, when given. */
  btmNo: string | null;
}
export interface DryingCutGrams { goodKernel: number | null; immature: number | null; spotted: number | null; rejection: number | null; void: number | null; oil: number | null; shell: number | null }

/** IssuedToProduction row reached via the same idTransfer -> BtmIntake.btmNo hop as `btmIntakes`. */
export interface LinkedIssuedToProduction {
  id: string;
  btmNo: string;
  date: string | null;
  sourceBin: string | null;
  dryBin: string | null;
  binStatus: string | null;
}

export interface ReceiptLinks {
  /** The receipt's OWN Lot, assigned at its unit warehouse — now the join key. Null until a
   * discharge sheet covers it. */
  lotNo: string | null;
  lotWarehouse: string | null;
  /** This receipt's own FICHE, shown only so each row's `ficheAgrees` is checkable. */
  fiche: string | null;
  dryingJobs: LinkedDryingJob[];
  transfers: LinkedTransfer[];
  btmIntakes: LinkedBtmIntake[];
  dispatches: LinkedDispatch[];
  warehouseReceiving: LinkedWarehouseReceiving[];
  dryingBatches: LinkedDryingBatchRow[];
  issuedToProduction: LinkedIssuedToProduction[];
  /** The BKTs this Lot is on, oldest first: a Lot bigger than one truck goes on several. `transfers` above is the imported sheet. */
  bkts: { id: string; dispatchedAt: string | null; receivedAt: string | null }[];
  /** The production batch holding the bin this Lot is in now. */
  batchCode: string | null;
}

export interface DispatchPayload {
  /** Step 1: the truck's two CCA fiches' numbers, and where its RCN comes from. */
  sourceFicheNo?: string; transferFicheNo?: string; origin?: string;
  /** The warehouse receipt number the dispatch is recorded against (required). */
  whReceiptNo: string;
  /** Each line's quality as dispatched: measured for a Bin; for a Lot, prefilled from its quality check and changed only if re-measured. */
  lines?: { lineId?: number; receiptId?: string; moisture?: string; kor?: string; nutCount?: string }[];
  truckNo: string; transporter?: string | null; driver?: string | null; driverPhone?: string | null; dispatchedGrossKg?: number | string | null;
}
export interface ReceivePayload {
  /** The receiving warehouse's own receipt number for this arrival (required). */
  whReceiptNo: string;
  /** The truck's total. Left out when counted per Lot: the server adds up `lines[].bagsReceived`. */
  bagsReceived?: number | string; receivedGrossKg: number | string; damagedBags?: number | string | null;
  korReceived?: number | string | null; moistureReceived?: number | string | null; nutCountReceived?: number | string | null;
  receivedComment?: string | null; receivedLotNoRaw?: string | null;
  /** Per line: the bin it was unloaded into at this site (required), and optionally the bags of it counted off the truck. */
  lines: { lineId?: number; receiptId?: string; binCode: string; bagsReceived?: string }[];
}

/** What a plan can be created or corrected with — the writable subset of DeliveryPlan; everything else is derived. */
export interface DeliveryPlanPayload {
  supplierName?: string; supplierCode?: string | null;
  expectedQuantityKg?: number | string | null; expectedTruckType?: string | null; expectedTrucks?: number | string | null;
  expectedOrigin?: string | null; expectedArrivalDate?: string; expectedDeliveryEnd?: string | null; plannedDeliveryDate?: string | null;
  destinationWarehouse?: string; destinationStore?: string | null; fundingReference?: string | null; planningBasis?: string | null;
  remarks?: string | null; cancelled?: boolean; cancelReason?: string | null;
}

/** Per-receipt downstream flags for Reception's status column (backend's
 * services/receiptsDownstream.ts) — replaces the separate Dispatch to Central / Receiving from
 * Unit / Issue to Production sidebar pages with one status chip per receipt. */
export interface DownstreamStatus {
  receiptId: string;
  dispatched: boolean;
  received: boolean;
  dried: boolean;
  issued: boolean;
}

/** One CHARGEMENT line (backend/prisma/schema.prisma's WarehouseDispatchLine) — one row per sheet
 * LINE, not per dispatch; group by vyogeNumber for a document-level view. Numeric/date fields come
 * back as strings on the wire like every other stage field — never coerced client-side, per this
 * repo's "never silently fix" rule. */
export interface WarehouseDispatchLine {
  id: string;
  sn: number | null;
  chargeDate: string | null;
  chargeDateRaw: string | null;
  warehouseSite: string | null;
  vyogeNumber: string | null;
  remark: string | null;
  scaleLocation: string | null;
  warehouse: string | null;
  whOrDirect: string | null;
  bin: string | null;
  origin: string | null;
  truckNo: string | null;
  transporter: string | null;
  driver: string | null;
  phone: string | null;
  whReceiptNo: string | null;
  ficheCca: string | null;
  binwiseLoadedBags: number | null;
  totalBags: number | null;
  grossWt: string | null;
  netWeight: string | null;
  status: string | null;
  unloadingStatus: string | null;
  browns: string | null;
  voids: string | null;
  oil: string | null;
  totDefect: string | null;
  goodKernel: string | null;
  immature: string | null;
  spotted: string | null;
  totKernels: string | null;
  kor: string | null;
  shot: string | null;
  fot: string | null;
  usefulKernelsYield: string | null;
  totalYield: string | null;
  moisture: string | null;
  nc: string | null;
  shell: string | null;
  bagsYakro: number | null;
  grossYakro: string | null;
  differenceWeight: string | null;
  sheetRow: number | null;
  source: string | null;
  createdAt: string;
}

/** Drying Batch (backend/prisma/schema.prisma's DryingBatch) — both sites, consolidated. `lotNo`
 * is populated only when `lotNoRaw` is unambiguous (see the model's own comment) — a comma-joined
 * or numerically-concatenated value is never split, so `lotNo` stays null and `lotNoRaw` carries
 * the real cell text verbatim. Every real column on the model is declared below (not just the ones
 * DryingJobsPage's at-a-glance table renders — see RecordDetailModal's "View all fields" for the
 * rest); every value arrives as a string on the wire except `sn`/int columns (plain numbers). */
export interface DryingBatch {
  id: string;
  sn: number;
  /** Sun drying done in the app: the round of its Lot's drying (1, 2 …). Null on imported workbook rows. */
  round?: number | null;
  dryingDate: string | null;
  dryingDateRaw: string | null;
  warehouseSite: string | null;
  warehouse: string | null;
  sourceBinNo: string | null;
  destinationBinNo: string | null;
  lotNoRaw: string | null;
  lotNo: string | null;
  whReceiptNoRaw: string | null;
  ficheNoRaw: string | null;
  originRaw: string | null;
  supplierNameRaw: string | null;
  supplierCodeRaw: string | null;
  ccakSupplierCodeRaw: string | null;
  status: string | null;
  dryType: string | null;
  destinationRaw: string | null;
  issuedGrossWithBagsPalletsKg: string | null;
  issuedPalletWeightKg: string | null;
  issuedGrossWithBagsKg: string | null;
  issuedBags: number | null;
  issuedNetWeightKg: string | null;
  receivedGrossWithBagsPalletsKg: string | null;
  receivedPalletWeightKg: string | null;
  receivedGrossWithBagsKg: string | null;
  receivedBags: number | null;
  receivedNetWeightKg: string | null;
  inputMoisturePct: string | null;
  inputNutCount: string | null;
  inputKor: string | null;
  outputMoisturePct: string | null;
  outputNutCount: string | null;
  outputKor: string | null;
  oil: string | null;
  rejection: string | null;
  goodKernel: string | null;
  immature: string | null;
  spotted: string | null;
  shell: string | null;
  void: string | null;
  moistureLossPct: string | null;
  dryingLossKg: string | null;
  dryingLossPct: string | null;
  triageLossKg: string | null;
  triageLossPct: string | null;
  damagedNutsKg: string | null;
  inputBagsForDrying: number | null;
  outputBagsAfterDrying: number | null;
  dryingOrPicking: string | null;
  remarks: string | null;
  issuedToProduction: string | null;
  reDryingDate: string | null;
  reDryingDateRaw: string | null;
  moistureFirstRedryPct: string | null;
  moistureSecondDryPct: string | null;
  issuedToProduction3: string | null;
  remarks4: string | null;
  needsLotAllocationClarificationRaw: string | null;
  sheetRow: number | null;
  source: string | null;
  createdAt: string;
}

/** Drying & Sorting Report (backend/prisma/schema.prisma's DryingSortingReport) — Bouaké-side
 * detail, 57 real rows. Same lotNo/lotNoRaw discipline as DryingBatch, and same "every real column
 * declared" discipline. */
export interface DryingSortingReport {
  id: string;
  sn: number | null;
  dryingDate: string | null;
  dryingDateRaw: string | null;
  warehouseSite: string | null;
  warehouse: string | null;
  unloadingBin: string | null;
  afterDryingBin: string | null;
  lotNoRaw: string | null;
  lotNo: string | null;
  whReceiptNoRaw: string | null;
  origin: string | null;
  supplierName: string | null;
  supplierCodeAnagroci: string | null;
  supplierCodeCcak: string | null;
  issuedNetWeightGrn: string | null;
  receivedNetWeightAfterDrying: string | null;
  inputMoisture: string | null;
  inputNutCount: string | null;
  inputKor: string | null;
  outputMoisture: string | null;
  outputNutCount: string | null;
  outputKor: string | null;
  drainageLossKg: string | null;
  lossPct: string | null;
  drainageLossKg2: string | null;
  drainageLossPct: string | null;
  goodOrDriedSacs: string | null;
  damagedNutsKgTriage: string | null;
  totalSacReceived: string | null;
  inputBagsForDrying: number | null;
  outputBagsAfterDrying: number | null;
  dryingPicking: string | null;
  remarks: string | null;
  sheetRow: number | null;
  source: string | null;
  createdAt: string;
}

/** Issued to Production Section (backend/prisma/schema.prisma's IssuedToProduction) — every field
 * is a plain string on both the sheet and the wire (no Decimal/Int columns on this model at all).
 * No site column exists on this table (see services/issuedToProduction.ts's header). */
export interface IssuedToProductionRow {
  id: string;
  btmNo: string | null;
  sNo: string | null;
  date: string | null;
  rcn: string | null;
  sourceBin: string | null;
  dryBin: string | null;
  binStatus: string | null;
  korIssued: string | null;
  nutCount: string | null;
  gk: string | null;
  moisture: string | null;
  immature: string | null;
  spotted: string | null;
  rejection: string | null;
  oilGram: string | null;
  voidGram: string | null;
  shellGram: string | null;
  ficheNo: string | null;
  bagInStockAfterDry: string | null;
  noOfBagIssuedToProduction: string | null;
  avgBagWtEmptyBag: string | null;
  bagWtEmptyBag: string | null;
  noOfPallet: string | null;
  avgPalletWt: string | null;
  palletWeightKg: string | null;
  grossWtBeforeDry: string | null;
  grossWtAfterDryingWithJuteBag: string | null;
  netWtWithoutJuteBag: string | null;
  dateOfIssueToCalibration: string | null;
  receivedByProductionNetWt: string | null;
  issuedFrom: string | null;
  diffInIssue: string | null;
  remarks: string | null;
  checkValue: string | null;
  sheetRow: number | null;
  source: string | null;
  createdAt: string;
}

/** A warehouse's opening jute bag count (backend's services/juteOpeningBalances.ts). */
export interface OpeningBalanceRow {
  id: string;
  warehouse: string;
  date: string | null;
  bags: number;
  remarks: string | null;
  createdBy: string | null;
  updatedBy: string | null;
}

/** Empty jute bags received from another warehouse (backend's services/juteEmptyBagReceipts.ts). */
export interface EmptyBagReceiptRow {
  id: string;
  sn: number | null;
  date: string | null;
  fromWarehouse: string;
  warehouse: string;
  truckNumber: string | null;
  warehouseReceiptNo: string | null;
  bagsReceived: number;
  responsibleParty: string;
  createdBy: string | null;
}

/** Jute bags received from a vendor (backend's services/juteVendorReceipts.ts). */
export interface VendorReceiptRow {
  id: string;
  sn: number | null;
  date: string | null;
  warehouse: string;
  vendorName: string;
  deliveryNoteNo: string;
  invoicedQty: number;
  receivedQty: number;
  shortQty: number;
  remarks: string | null;
  createdBy: string | null;
}

/** Warehouse activity Ledger (backend/prisma/schema.prisma's WarehouseActivityLedgerEntry) — no
 * site column at all (the sheet itself has none, confirmed) — every field is a plain string. */
export interface WarehouseActivityLedgerEntry {
  id: string;
  activityDate: string | null;
  activityDateRaw: string | null;
  activityType: string | null;
  particulars: string | null;
  offloaded: string | null;
  bags: string | null;
  quantityMt: string | null;
  ficheNo: string | null;
  lotNo: string | null;
  vendor: string | null;
  rate: string | null;
  total: string | null;
  referenceNo: string | null;
  remarks: string | null;
  grossWeightWithPalletKg: string | null;
  palletCount: string | null;
  grossWeightKg: string | null;
  grossWeightWithoutPalletKg: string | null;
  netWeightKg: string | null;
  /** Entries recorded in the app only (null on rows imported from the sheet). */
  warehouse?: string | null;
  locationFrom?: string | null;
  locationTo?: string | null;
  moisturePct?: string | null;
  quantityBeforeKg?: string | null;
  quantityAfterKg?: string | null;
  sheetRow: number | null;
  source: string | null;
  createdAt: string;
}

/** WarehouseDischarge (backend/prisma/schema.prisma) — shared by the unit-side DISCHARGEMENT
 * import and the both-sites Warehouse Receiving import, ~110 real columns (two quality panels,
 * plus a second "q1"/"q2" pair from the richer Warehouse Receiving source). Only the columns the
 * list page actually renders as table columns are declared explicitly; the index signature covers
 * every other real column so RecordDetailModal's "View all fields" still shows all of them — a
 * full hand-enumeration of ~110 fields here would be far more likely to drift from schema.prisma
 * than to help, unlike DryingBatch/DryingSortingReport's much smaller models above. */
export interface WarehouseDischargeRow {
  id: string;
  sn: number;
  warehouseSite: string;
  warehouse: string | null;
  lotNo: string;
  ficheCca: string;
  truckNo: string | null;
  arrivalDate: string | null;
  arrivalDateRaw: string | null;
  dischargeDate: string | null;
  dischargeDateRaw: string | null;
  origin: string | null;
  supplierName: string | null;
  totalRecd: number | null;
  netWeight: string | null;
  [key: string]: unknown;
}
