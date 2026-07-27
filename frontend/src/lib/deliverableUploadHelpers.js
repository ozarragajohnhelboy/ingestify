import { isTrjIdInput, parseProjectInput } from "./uploadClassification.js";
import { resolveDeliverableProjectRef } from "./uploadConstants.js";

/**
 * Whether a deliverable queue row can upload (valid project or N/A + location).
 * @param {{ projectId?: string, locationId?: string, projectIdNotApplicable?: boolean }} item
 */
export function isDeliverableQueueItemReady(item) {
  if (!isTrjIdInput(item?.locationId || "")) return false;
  if (item?.projectIdNotApplicable) return true;
  return Boolean(parseProjectInput(item?.projectId || ""));
}

/**
 * project_code sent to the deliverable upload API / dim_proj.
 * @param {{ projectId?: string, projectIdNotApplicable?: boolean }} item
 */
export function deliverableProjectCodeForItem(item) {
  return resolveDeliverableProjectRef(item?.projectId, Boolean(item?.projectIdNotApplicable));
}
