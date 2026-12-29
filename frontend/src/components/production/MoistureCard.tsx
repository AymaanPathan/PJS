import { useState } from "react";
import { ReviewBar } from "./ReviewBar";
import { CutTestTotal, MoistureCheckForm, FiguresRow, SHEET_FIELDS } from "./MoistureCheckForm";
import { Button } from "../ui/Button";
import { Pill } from "../ui/Pill";
import { api, ApiError } from "../../repository/api";
import { MOISTURE_DECISION_LABELS, askQualityProblem, moistureCheckRefusal, qualityAt, type RcnCheckPoint } from "@anagroci/contract/domain/rcnReceipt";
import { LOAD_REQUEST_KIND } from "@anagroci/contract/domain/qualityRequests";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import type { MoistureCheck, RcnReceipt } from "@anagroci/contract/types/rcnReceipt";

/**
 * The load's quality check, the client's "2. Input RCN Quality report" (user, 30 Nov 2026): the Warehouse Incharge asks the
 * QFS Officer for it, the QFS Officer fills it in (here, or on their Quality checks page) and sends it, and the Warehouse
 * Incharge approves it. An Admin may enter one directly. It never holds the weighing back. `point` "issue" is the same check
 * when the warehouse gives the load (4 Dec 2026): its own ask, check and approval, its own sheet's usual ranges.
 */
export function MoistureCard({ receipt, point = "intake", canAsk, canEnter, direct, onChanged }: {
  receipt: RcnReceipt;
  point?: RcnCheckPoint;
  /** Ask the QFS Officer, cancel the ask, approve or reject their check (Admin / Warehouse Incharge). */
  canAsk: boolean;
  /** Fill the check in (the QFS Officer once asked; an Admin directly). */
  canEnter: boolean;
  direct: boolean;
  onChanged: () => void;
}) {
  const { checks, quality, request: ask } = qualityAt(receipt, point);
  const pending = checks.find((c) => c.status === "submitted");
  const current = pending ?? checks.filter((c) => c.status === "approved").at(-1);
  const earlier = checks.filter((c) => c !== current).reverse();
  const canFill = canEnter && moistureCheckRefusal(quality, !direct) === null;

  return (
    <div className="space-y-4">
      {quality === "on_hold" && current && (
        <p className="rounded-xl border border-danger-200 bg-danger-50 text-danger-800 px-4 py-3 text-[12px]">
          <b>Failed:</b> moisture was {current.moisture} %. {point === "issue" ? "Ask for a new check once the load has dried." : "The weighing goes on; ask for a new check once the load has dried."}
        </p>
      )}

      {current && <CheckDetails check={current} />}

      {ask && !pending && (
        <p className="rounded-xl border border-ambernut-200 bg-ambernut-50 text-ambernut-900 px-4 py-3 text-[12px]">
          {ask.askedBy ?? "The Warehouse Incharge"} asked the QFS Officer for this check on {formatDateTime(ask.askedAt)}.
          {canEnter ? "" : " It shows on their Quality checks page."}
        </p>
      )}

      {canAsk && <AskBar receipt={receipt} point={point} onChanged={onChanged} />}

      {canFill && <MoistureCheckForm receiptId={receipt.id} point={point} direct={direct} onSaved={onChanged} />}
      {canEnter && !canFill && !pending && quality !== "ok" && (
        <p className="text-[13px] text-warmstone-500">The Warehouse Incharge hasn't asked for a quality check of this load yet.</p>
      )}
      {!canAsk && !canEnter && !current && !ask && <p className="text-[13px] text-warmstone-500">Not asked yet: the Warehouse Incharge asks the QFS Officer for it.</p>}

      {pending && (canAsk ? (
        <ReviewBar
          applies={pending.decision === "ok" ? "the load's quality is OK." : "the load's quality is Failed · on hold."}
          onApprove={() => api.approveMoistureCheck(pending.id)}
          onReject={(reason) => api.rejectMoistureCheck(pending.id, reason)}
          onDone={onChanged}
        />
      ) : (
        <p className="rounded-xl border border-ambernut-200 bg-ambernut-50 text-ambernut-900 px-4 py-3 text-[12px]">Sent. Waiting for the Warehouse Incharge to approve.</p>
      ))}

      {earlier.length > 0 && (
        <div>
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500 mb-1.5">Earlier checks</h4>
          <ul className="space-y-1 text-[12px] text-warmstone-700">
            {earlier.map((c) => (
              <li key={c.id}>
                {formatDateTime(c.submittedAt)} · moisture {c.moisture} % · {MOISTURE_DECISION_LABELS[c.decision]} · {c.submittedBy}
                {c.status === "rejected" && <span className="text-danger-700"> · rejected by {c.reviewedBy}: {c.rejectReason}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The Warehouse Incharge's side: ask the QFS Officer for the check (again, after a failed or an earlier one), or take the
 * ask back. Asking puts the load on the QFS Officer's Quality checks page at once (live updates).
 */
function AskBar({ receipt, point, onChanged }: { receipt: RcnReceipt; point: RcnCheckPoint; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { checks, quality, request: ask } = qualityAt(receipt, point);
  const refused = askQualityProblem(quality);
  if (!ask && refused) return null;

  async function run(call: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await call();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const again = checks.some((c) => c.status === "approved");
  // QFS checks the load as issued, so the issue is saved, whole, first (7 Dec 2026; the server refuses the same).
  const notIssued = point === "issue" && !receipt.issue;
  return (
    <div className="space-y-1.5">
      {ask ? (
        <Button variant="secondary" icon="close" disabled={busy} onClick={() => void run(() => api.cancelQualityRequest(ask.id))}>Take back the request</Button>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button icon="science" disabled={busy || notIssued} onClick={() => void run(() => api.openQualityRequest(LOAD_REQUEST_KIND[point], { kind: "load", loadId: receipt.id }))}>
            {again ? "Ask QFS for a new check" : "Ask QFS for the quality check"}
          </Button>
          <span className="text-[12px] text-warmstone-500">
            {notIssued
              ? "Save the issue above first, with every field filled in: QFS checks the load as issued."
              : "The QFS Officer sees it on their Quality checks page; you approve their check here or in Approvals."}
          </span>
        </div>
      )}
      {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
    </div>
  );
}

/** A saved check, as its row in the quality report: the sheet's columns in order, then what they work out to. */
function CheckDetails({ check }: { check: MoistureCheck }) {
  const values: Record<string, string | undefined> = { nutCount: check.nutCount, moisture: check.moisture, sampleG: check.sampleG, ...check.grams };
  return (
    <div className="rounded-xl border border-warmstone-200 bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={check.decision === "ok" ? "entry" : "gap"} label={MOISTURE_DECISION_LABELS[check.decision]} />
        <Pill tone={check.status === "approved" ? "term" : "decision"} label={check.status === "approved" ? "Approved" : "Waiting for approval"} />
        <span className="text-[12px] text-warmstone-500">
          by {check.submittedBy}, {formatDateTime(check.submittedAt)}
          {check.status === "approved" && check.reviewedBy && check.reviewedBy !== check.submittedBy && ` · approved by ${check.reviewedBy}`}
        </span>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-2">
        {SHEET_FIELDS.map((f) => (
          <div key={f.key}>
            <dt className="text-[11px] font-semibold text-warmstone-500">{f.label}</dt>
            <dd className="text-[13px] font-medium text-warmstone-900 tabular-nums">{values[f.key] || "-"}</dd>
          </div>
        ))}
      </dl>
      <CutTestTotal values={values} />
      <FiguresRow values={values} />
    </div>
  );
}
