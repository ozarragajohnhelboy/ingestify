import { useEffect, useMemo, useState } from "react";
import {
  deliverableStudyTypeGroupsForTopFolder,
  deliverableStudyTypeOptionLabel,
  studyTypeTopFolderForId,
  STUDY_TYPE_TOP_FOLDERS,
} from "../lib/deliverableStudyTypes.js";

/**
 * Two-step study type picker: top sample folder (Contracts / Private / Special Projects),
 * then study type grouped by subfolder (NYC, Class, Parking, …).
 */
export function DeliverableStudyTypeSelect({
  studyTypeId,
  onStudyTypeChange,
  inputCls,
  labelMutedCls,
  disabled = false,
  topFolders = STUDY_TYPE_TOP_FOLDERS,
  groupsForTopFolder = deliverableStudyTypeGroupsForTopFolder,
}) {
  const derivedTop = studyTypeTopFolderForId(studyTypeId);
  const [topFolder, setTopFolder] = useState(derivedTop);

  useEffect(() => {
    if (derivedTop) setTopFolder(derivedTop);
  }, [derivedTop]);

  const subGroups = useMemo(
    () => (topFolder ? groupsForTopFolder(topFolder) : []),
    [topFolder, groupsForTopFolder]
  );

  const studyStillValid = useMemo(() => {
    if (!studyTypeId) return true;
    return subGroups.some((group) => group.options.some((row) => row.id === studyTypeId));
  }, [studyTypeId, subGroups]);

  const labelCls = `mb-1 block text-[10px] font-semibold uppercase tracking-wider ${labelMutedCls}`;

  return (
    <div className="grid gap-2 sm:grid-cols-2 max-w-2xl">
      <div>
        <label className={labelCls}>Sample folder</label>
        <select
          value={topFolder}
          onChange={(e) => {
            const next = e.target.value;
            setTopFolder(next);
            if (studyTypeId && studyTypeTopFolderForId(studyTypeId) !== next) {
              onStudyTypeChange("");
            }
          }}
          className={inputCls}
          disabled={disabled}
        >
          <option value="">Select folder</option>
          {topFolders.map((folder) => (
            <option key={folder} value={folder}>
              {folder}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>
          Study type <span className="text-red-400">*</span>
        </label>
        <select
          value={studyStillValid ? studyTypeId || "" : ""}
          onChange={(e) => onStudyTypeChange(e.target.value)}
          className={inputCls}
          disabled={disabled || !topFolder}
        >
          <option value="">{topFolder ? "Select study type" : "Choose a folder first"}</option>
          {subGroups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((study) => (
                <option key={study.id} value={study.id}>
                  {deliverableStudyTypeOptionLabel(study)}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  );
}
