/**
 * The warehouse's issue of a load to production (4 Dec 2026): the client's "Factory Warehouse RCN Transfer to Production
 * Report" row, typed by the warehouse for a load it recorded. One per load, saved again to correct it. The rules are the
 * contract's (domain/rcnIssue.ts): what can't be right is refused, the rest only warns on the screen.
 */
import { RCN_ISSUE_FIELDS, rcnIssueError } from "@anagroci/contract/domain/rcnIssue";
import type { RcnIssueInput, RcnReceipt } from "@anagroci/contract/types/rcnReceipt";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { blankToNull, loadView, receiptAt } from "./rcnReceipts.js";

export async function saveRcnIssue(site: string, actorId: string, id: string, input: RcnIssueInput): Promise<RcnReceipt> {
  const problem = rcnIssueError(input);
  if (problem) throw new ValidationError(problem);
  const row = await prisma.$transaction(async (tx) => {
    await receiptAt(tx, site, id);
    const values = Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, blankToNull(input[f])]));
    // The required ones are there: rcnIssueError refused a blank.
    const data = { ...values, rcnType: values.rcnType!, binStatus: values.binStatus!, bags: values.bags!, avgBagKg: values.avgBagKg!, grossKg: values.grossKg!, savedById: actorId };
    await tx.rcnIssue.upsert({ where: { rcnReceiptId: id }, create: { rcnReceiptId: id, ...data }, update: data });
    return receiptAt(tx, site, id);
  });
  return loadView(row);
}
