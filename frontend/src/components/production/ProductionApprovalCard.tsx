import { Link } from "react-router-dom";
import { Card } from "../ui/Card";
import { Pill } from "../ui/Pill";
import { ReviewBar } from "./ReviewBar";
import { api } from "../../repository/api";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { PRODUCTION_APPROVAL_LABELS, type ProductionApproval } from "@anagroci/contract/domain/productionApprovals";

/**
 * One production item on the Approvals page: what it is, where it comes from, and the same approve / reject bar its own
 * page shows (ReviewBar), calling the same routes. A weighed load is not here: its final weight puts it in the silos.
 */
export function ProductionApprovalCard({ item, onDone }: { item: ProductionApproval; onDone: () => void }) {
  const run = `/production/runs/${encodeURIComponent(item.runCode)}`;
  const href = item.loadId
    ? `${run}/loads/${encodeURIComponent(item.loadId)}?step=moisture`
    : item.kind === "sizing_check" ? `${run}?stage=intake` : run;

  return (
    <Card>
      <div className="px-5 py-4 space-y-3">
        <div className="flex items-start gap-3 flex-wrap">
          <Pill tone="decision" label={PRODUCTION_APPROVAL_LABELS[item.kind]} />
          <div className="min-w-0 flex-1">
            <Link to={href} className="text-[13px] font-bold text-brand-700 hover:text-brand-800">{item.title}</Link>
            <p className="text-[13px] text-warmstone-800 mt-0.5 tabular-nums">{item.detail}</p>
            <p className="text-[12px] text-warmstone-500 mt-0.5">
              Production run <span className="font-mono">{item.runName ? `${item.runCode} (${item.runName})` : item.runCode}</span>
              {item.submittedBy ? ` · from ${item.submittedBy}` : ""} · {formatDateTime(item.at)}
            </p>
          </div>
        </div>
        <Decision item={item} onDone={onDone} />
      </div>
    </Card>
  );
}

function Decision({ item, onDone }: { item: ProductionApproval; onDone: () => void }) {
  const id = item.id;
  switch (item.kind) {
    case "moisture_check":
      return <ReviewBar applies="the load's moisture check counts." onApprove={() => api.approveMoistureCheck(Number(id))} onReject={(r) => api.rejectMoistureCheck(Number(id), r)} onDone={onDone} />;
    case "sizing_check":
      return <ReviewBar applies="the silo's check counts." onApprove={() => api.approveSizingCheck(Number(id))} onReject={(r) => api.rejectSizingCheck(Number(id), r)} onDone={onDone} />;
    case "lot_entry":
      return <ReviewBar applies="the check counts on the Lot." onApprove={() => api.approveLotEntry(Number(id))} onReject={(r) => api.rejectLotEntry(Number(id), r)} onDone={onDone} />;
  }
}
