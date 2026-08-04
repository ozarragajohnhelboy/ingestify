import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  deliverableStudyTypeCascaderLabel,
  deliverableStudyTypeLeafLabel,
  deliverableStudyTypesForProjectStudy,
  getDeliverableStudyType,
  regionGroupsForProjectStudy,
  STUDY_TYPE_TOP_FOLDERS,
  studyTypesForProjectType,
  studyTypeTopFolderForId,
} from "../lib/deliverableStudyTypes.js";

function ChevronDown({ className = "" }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`h-4 w-4 shrink-0 opacity-60 ${className}`} aria-hidden>
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.25a.75.75 0 01-1.06 0L5.21 8.29a.75.75 0 01.02-1.08z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function PickerColumn({ title, children, emptyLabel = "Select a parent option" }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="shrink-0 border-b border-slate-200 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:text-slate-400">
        {title}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {children || (
          <p className="px-2 py-6 text-center text-sm text-slate-500 dark:text-slate-400">{emptyLabel}</p>
        )}
      </div>
    </div>
  );
}

/**
 * Hierarchical study picker: Project Type › Study type › Region.
 * Opens a full-screen portal dialog with three columns visible at once.
 */
export function DeliverableStudyTypeSelect({
  studyTypeId,
  onStudyTypeChange,
  inputCls,
  labelMutedCls,
  disabled = false,
  topFolders = STUDY_TYPE_TOP_FOLDERS,
  layout = "stacked",
}) {
  const listboxId = useId();
  const rootRef = useRef(null);
  const dialogRef = useRef(null);
  const [open, setOpen] = useState(false);

  const selectedRow = useMemo(() => getDeliverableStudyType(studyTypeId), [studyTypeId]);
  const derivedProjectType = studyTypeTopFolderForId(studyTypeId);

  const [activeProjectType, setActiveProjectType] = useState(derivedProjectType || topFolders[0] || "");
  const [activeStudy, setActiveStudy] = useState(selectedRow?.study || "");

  useEffect(() => {
    if (!open) return;
    setActiveProjectType(derivedProjectType || topFolders[0] || "");
    setActiveStudy(selectedRow?.study || "");
  }, [open, derivedProjectType, selectedRow?.study, topFolders]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const studyOptions = useMemo(
    () => (activeProjectType ? studyTypesForProjectType(activeProjectType) : []),
    [activeProjectType]
  );

  const peers = useMemo(() => {
    if (!activeProjectType || !activeStudy) return [];
    return deliverableStudyTypesForProjectStudy(activeProjectType, activeStudy);
  }, [activeProjectType, activeStudy]);

  const regionGroups = useMemo(() => {
    if (!activeProjectType || !activeStudy) return [];
    return regionGroupsForProjectStudy(activeProjectType, activeStudy);
  }, [activeProjectType, activeStudy]);

  const labelCls = `mb-1 block text-[10px] font-semibold uppercase tracking-wider ${labelMutedCls}`;
  const itemCls =
    "flex w-full items-center rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-slate-100 dark:hover:bg-slate-800";
  const activeItemCls = "bg-blue-50 font-medium text-blue-700 dark:bg-blue-950/50 dark:text-blue-300";
  const selectedItemCls = "bg-slate-100 dark:bg-slate-800";
  const triggerLabel = selectedRow ? deliverableStudyTypeCascaderLabel(studyTypeId) : "";

  const pickProjectType = (projectType) => {
    setActiveProjectType(projectType);
    const studies = studyTypesForProjectType(projectType);
    const stillValid = studies.some((entry) => entry.study === activeStudy);
    if (!stillValid) {
      setActiveStudy(studies[0]?.study || "");
    }
  };

  const pickStudy = (study) => {
    const rows = deliverableStudyTypesForProjectStudy(activeProjectType, study);
    if (rows.length === 1) {
      onStudyTypeChange(rows[0].id);
      setOpen(false);
      return;
    }
    setActiveStudy(study);
  };

  const pickLeaf = (id) => {
    onStudyTypeChange(id);
    setOpen(false);
  };

  const pickerDialog = open
    ? createPortal(
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4 sm:p-6">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            aria-label="Close study configuration picker"
            onClick={() => setOpen(false)}
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${listboxId}-dialog-title`}
            className="relative z-[1] flex w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            style={{ maxHeight: "min(85vh, 36rem)" }}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
              <div>
                <h3 id={`${listboxId}-dialog-title`} className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Choose study configuration
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Project type, study type, and region — all in one view
                </p>
              </div>
              <button
                type="button"
                className="rounded-md px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                onClick={() => setOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 dark:divide-slate-700 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <PickerColumn title="Project type">
                {topFolders.map((projectType) => {
                  const active = activeProjectType === projectType;
                  return (
                    <button
                      key={projectType}
                      type="button"
                      className={`${itemCls} ${active ? activeItemCls : ""}`}
                      onClick={() => pickProjectType(projectType)}
                    >
                      <span className="truncate">{projectType}</span>
                    </button>
                  );
                })}
              </PickerColumn>

              <PickerColumn
                title="Study type"
                emptyLabel={activeProjectType ? "No study types" : "Choose a project type"}
              >
                {activeProjectType
                  ? studyOptions.map(({ study, options }) => {
                      const active = activeStudy === study;
                      const singleLeaf = options.length === 1;
                      return (
                        <button
                          key={study}
                          type="button"
                          className={`${itemCls} ${active ? activeItemCls : ""}`}
                          onClick={() => pickStudy(study)}
                        >
                          <span className="truncate">{study}</span>
                          {singleLeaf ? (
                            <span className="ml-2 shrink-0 text-[10px] uppercase tracking-wide text-slate-400">
                              1 option
                            </span>
                          ) : (
                            <span className="ml-2 shrink-0 text-[10px] tabular-nums text-slate-400">
                              {options.length}
                            </span>
                          )}
                        </button>
                      );
                    })
                  : null}
              </PickerColumn>

              <PickerColumn
                title="Region"
                emptyLabel={
                  activeProjectType && activeStudy
                    ? peers.length <= 1
                      ? "This study type has only one configuration"
                      : "No regions"
                    : "Choose a study type"
                }
              >
                {activeProjectType && activeStudy && peers.length > 1
                  ? regionGroups.flatMap((group) => group.options).map((row) => {
                      const leafLabel = deliverableStudyTypeLeafLabel(row, peers);
                      const selected = row.id === studyTypeId;
                      return (
                        <button
                          key={row.id}
                          type="button"
                          className={`${itemCls} ${selected ? selectedItemCls : ""}`}
                          onClick={() => pickLeaf(row.id)}
                        >
                          <span className="truncate">{leafLabel}</span>
                        </button>
                      );
                    })
                  : null}
              </PickerColumn>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  const field = (
    <div className="min-w-0" ref={rootRef}>
      <label className={labelCls} htmlFor={`${listboxId}-trigger`}>
        Study configuration <span className="text-red-400">*</span>
      </label>
      <button
        id={`${listboxId}-trigger`}
        type="button"
        className={`${inputCls} flex w-full items-center justify-between gap-2 text-left`}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((value) => !value);
        }}
      >
        <span className={`truncate ${triggerLabel ? "" : "opacity-60"}`}>
          {triggerLabel || "Project type › Study type › Region"}
        </span>
        <ChevronDown />
      </button>
      {pickerDialog}
    </div>
  );

  if (layout === "inline") {
    return field;
  }

  return <div className="max-w-md">{field}</div>;
}
