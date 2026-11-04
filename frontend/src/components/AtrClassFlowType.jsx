import { useState } from "react";
import {
  ATR_CLASS_GROUP_LABELS,
  atrClassNumber,
  declareAtrClassGroup,
  removeAtrClassGroup,
  toggleAtrClassGroup,
  undeclaredAtrClassKeys,
} from "../lib/atrClassGroups.js";

function boxCls(on, d, disabled) {
  const onColor = d ? "border-blue-500/50 bg-blue-500/15 text-blue-200" : "border-blue-300 bg-blue-50 text-blue-700";
  const offColor = d ? "border-[#1e3052] text-slate-400" : "border-slate-300 text-slate-500";
  const hover = disabled ? "" : d ? " hover:bg-[#1e3052]/40" : " hover:bg-slate-50";
  return `flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-semibold transition-colors ${
    disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
  } ${on ? onColor : `${offColor}${hover}`}`;
}

function FlowCheck({ label, checked, disabled, onChange, d, ariaLabel }) {
  return (
    <label className={`${boxCls(checked, d, disabled)} min-w-0 w-full`}>
      <input
        type="checkbox"
        aria-label={ariaLabel || label}
        className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="whitespace-nowrap">{label}</span>
    </label>
  );
}

function GroupRow({ group, locked, onToggle, onRemove, d, theme }) {
  const numbers = group.classes.map(atrClassNumber).join(", ");
  return (
    <div className="flex items-center gap-2">
      <label className={`${boxCls(group.on, d, locked)} min-w-0 flex-1`}>
        <input
          type="checkbox"
          aria-label={`Show ${group.label}`}
          className="h-3.5 w-3.5 shrink-0 rounded accent-blue-600"
          checked={group.on}
          disabled={locked}
          onChange={(event) => onToggle(group.label, event.target.checked)}
        />
        <span className="whitespace-nowrap">{group.label}</span>
        <span className={`ml-auto shrink-0 font-normal ${theme.textSub}`}>Class {numbers}</span>
      </label>
      <button
        type="button"
        aria-label={`Remove ${group.label}`}
        disabled={locked}
        onClick={() => onRemove(group.label)}
        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-xs disabled:cursor-not-allowed disabled:opacity-50 ${
          d ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60" : "border-slate-300 text-slate-600 hover:bg-slate-100"
        }`}
      >
        ×
      </button>
    </div>
  );
}

function pendingClassKeys(checked, available) {
  const open = new Set(available);
  return checked.filter((key) => open.has(key));
}

/** Volume plus undeclared class checkboxes. Declare is only for classes. Volume and classes are exclusive. */
export default function AtrClassFlowType({
  classKeys,
  groups,
  onChange,
  volumeOn = true,
  onVolumeChange,
  disabled,
  d,
  theme,
  selectCls,
}) {
  const [checked, setChecked] = useState([]);
  const [label, setLabel] = useState(ATR_CLASS_GROUP_LABELS[0]);
  const available = undeclaredAtrClassKeys(classKeys, groups);
  const pending = pendingClassKeys(checked, available);
  const classLocked = Boolean(disabled || volumeOn);
  const volumeLocked = Boolean(disabled || pending.length);

  const toggleClass = (key, on) => {
    setChecked((current) => (on ? [...current, key] : current.filter((item) => item !== key)));
  };
  const setVolume = (on) => {
    if (on) setChecked([]);
    onVolumeChange?.(on);
  };
  const declare = () => {
    if (!pending.length) return;
    onVolumeChange?.(false);
    onChange(declareAtrClassGroup(groups, label, pending));
    setChecked([]);
  };
  const resetDeclared = () => {
    setChecked([]);
    onChange([]);
    onVolumeChange?.(true);
  };

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="grid grid-cols-3 gap-1.5">
        <FlowCheck
          label="Volume"
          checked={Boolean(volumeOn)}
          disabled={volumeLocked}
          onChange={setVolume}
          d={d}
        />
        {available.map((key) => {
          const number = atrClassNumber(key);
          return (
            <FlowCheck
              key={key}
              label={`Class ${number}`}
              ariaLabel={`Class ${number}`}
              checked={pending.includes(key)}
              disabled={classLocked}
              onChange={(on) => toggleClass(key, on)}
              d={d}
            />
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <select
          aria-label="Declare checked classes as"
          className={`${selectCls} min-w-0 flex-1 shadow-sm`}
          value={label}
          disabled={classLocked || !available.length}
          onChange={(event) => setLabel(event.target.value)}
        >
          {ATR_CLASS_GROUP_LABELS.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <button
          type="button"
          disabled={classLocked || !pending.length}
          onClick={declare}
          className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          Declare
        </button>
        <button
          type="button"
          disabled={disabled || (!groups.length && !pending.length)}
          onClick={resetDeclared}
          className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${
            d ? "border-[#1e3052] text-slate-200 hover:bg-[#1e3052]/60" : "border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
        >
          Reset
        </button>
      </div>
      {groups.length ? (
        <div className="flex flex-col gap-1.5">
          {groups.map((group) => (
            <GroupRow
              key={group.label}
              group={group}
              locked={classLocked}
              d={d}
              theme={theme}
              onToggle={(name, on) => onChange(toggleAtrClassGroup(groups, name, on))}
              onRemove={(name) => onChange(removeAtrClassGroup(groups, name))}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
