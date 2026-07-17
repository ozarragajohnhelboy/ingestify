/**
 * Raw Files upload progress steps — labels for uploader users.
 *
 * Fixed trail: Choose files → Review & set up → Uploading|Processing → Finished
 */

export const RAW_UPLOAD_STEP = {
  CHOOSE: "choose",
  PREPARE: "prepare",
  UPLOADING: "uploading",
  DONE: "done",
};

const STEP_ORDER = [
  RAW_UPLOAD_STEP.CHOOSE,
  RAW_UPLOAD_STEP.PREPARE,
  RAW_UPLOAD_STEP.UPLOADING,
  RAW_UPLOAD_STEP.DONE,
];

/** @type {Record<string, string>} */
const FILE_TYPE_LABELS = {
  bt: "Manual counts",
  metrocount: "Tube counts",
  trj: "Trajectory",
};

/**
 * @param {"bt" | "metrocount" | "trj" | string} uploadTab
 * @returns {string}
 */
export function rawUploadFileTypeLabel(uploadTab) {
  return FILE_TYPE_LABELS[uploadTab] || "Files";
}

/**
 * @param {{
 *   showHomeUpload: boolean,
 *   uploadTab?: string,
 *   loading?: boolean,
 *   hasResult?: boolean,
 *   postUploadMinimalUi?: boolean,
 *   isTrjUpload?: boolean,
 * }} state
 * @returns {"choose" | "prepare" | "uploading" | "done"}
 */
export function resolveRawUploadStep(state) {
  if (state.showHomeUpload) return RAW_UPLOAD_STEP.CHOOSE;
  if (state.loading) return RAW_UPLOAD_STEP.UPLOADING;
  if (state.hasResult || state.postUploadMinimalUi) return RAW_UPLOAD_STEP.DONE;
  return RAW_UPLOAD_STEP.PREPARE;
}

/**
 * Build a fixed 4-step progress model for the Raw Files upload path.
 *
 * @param {{
 *   showHomeUpload: boolean,
 *   uploadTab: "bt" | "metrocount" | "trj" | string,
 *   loading?: boolean,
 *   hasResult?: boolean,
 *   postUploadMinimalUi?: boolean,
 *   isTrjUpload?: boolean,
 * }} state
 * @returns {{
 *   activeStep: string,
 *   activeIndex: number,
 *   fileTypeLabel: string | null,
 *   steps: Array<{
 *     id: string,
 *     label: string,
 *     status: "complete" | "current" | "upcoming",
 *     clickable: boolean,
 *   }>,
 * }}
 */
export function buildRawUploadProgress(state) {
  const activeStep = resolveRawUploadStep(state);
  const activeIndex = STEP_ORDER.indexOf(activeStep);
  const isTrj = Boolean(state.isTrjUpload) || state.uploadTab === "trj";
  const uploadingLabel = isTrj ? "Processing" : "Uploading";

  const labels = {
    [RAW_UPLOAD_STEP.CHOOSE]: "Choose files",
    [RAW_UPLOAD_STEP.PREPARE]: "Review & set up",
    [RAW_UPLOAD_STEP.UPLOADING]: uploadingLabel,
    [RAW_UPLOAD_STEP.DONE]: "Finished",
  };

  const steps = STEP_ORDER.map((id, index) => {
    let status = "upcoming";
    if (index < activeIndex) status = "complete";
    else if (index === activeIndex) status = "current";

    return {
      id,
      label: labels[id],
      status,
      clickable: id === RAW_UPLOAD_STEP.CHOOSE && activeStep !== RAW_UPLOAD_STEP.CHOOSE,
    };
  });

  return {
    activeStep,
    activeIndex,
    fileTypeLabel:
      activeStep === RAW_UPLOAD_STEP.CHOOSE ? null : rawUploadFileTypeLabel(state.uploadTab),
    steps,
  };
}
