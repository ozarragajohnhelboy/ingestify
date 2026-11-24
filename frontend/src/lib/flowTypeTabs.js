/**
 * All Flow "Flow Type" tabs: Vehicles, Bikes, Pedestrians.
 * Vehicles holds every type except Bikes and Peds. Bikes and Pedestrians stay
 * disabled while the study has no data for them (an ATR never has Peds).
 */

import { isFlowCompareFile, normalizeClassificationTypeKey } from "./flowCompareCore.js";
import { atrBikesOn, withAtrBikes } from "./atrClassGroups.js";

export const FLOW_TYPE_TABS = [
  { id: "vehicles", label: "Vehicles" },
  { id: "bikes", label: "Bikes" },
  { id: "peds", label: "Pedestrians" },
];

export const PEDS_FLOW_TYPE_LABEL = "Peds";

/** True for the TMC Bikes type (Bike, Bikes, bikes). */
export function isBikeFlowType(type) {
  return normalizeClassificationTypeKey(type) === "bike";
}

/** TMC picker types split into the Vehicles tab and the Bikes tab. */
export function splitTmcFlowTypes(types) {
  const list = Array.isArray(types) ? types : [];
  return {
    vehicles: list.filter((type) => !isBikeFlowType(type)),
    bikes: list.filter(isBikeFlowType),
  };
}

/** True when any loaded TMC file is a Peds crosswalk file with counts. */
export function hasPedsFlowData(files) {
  return (Array.isArray(files) ? files : []).some((file) => (
    file?.series && Object.keys(file.series).length > 0 && !isFlowCompareFile(file)
  ));
}

/** The three tabs with `disabled` set from the data the study actually has. */
export function flowTypeTabStates({ atrView = false, bikeCount = 0, pedsAvailable = false } = {}) {
  return FLOW_TYPE_TABS.map((tab) => {
    if (tab.id === "bikes") return { ...tab, disabled: bikeCount === 0 };
    if (tab.id === "peds") return { ...tab, disabled: atrView || !pedsAvailable };
    return { ...tab, disabled: false };
  });
}

/** The wanted tab, or Vehicles when that tab has become disabled. */
export function activeFlowTypeTabId(tabs, wanted) {
  const found = (tabs || []).find((tab) => tab.id === wanted);
  return found && !found.disabled ? found.id : FLOW_TYPE_TABS[0].id;
}

/** Bikes tab rows. TMC lists its Bikes types. ATR has one separate Bikes count. */
export function bikeTabItems({
  atrView = false,
  bikeTypes = [],
  selectedTypes = [],
  atrBikeKeys = [],
  atrClassGroups = [],
  atrVolumeOn = false,
  onTypeToggle,
  onAtrGroupsChange,
} = {}) {
  if (atrView) {
    return atrBikeKeys.length ? [{
      id: "atr-bikes",
      label: "Bikes",
      checked: atrBikesOn(atrClassGroups),
      disabled: Boolean(atrVolumeOn),
      onChange: (on) => onAtrGroupsChange?.(withAtrBikes(atrClassGroups, atrBikeKeys, on)),
    }] : [];
  }
  return bikeTypes.map((type) => ({
    id: type,
    label: type,
    checked: selectedTypes.includes(type),
    disabled: false,
    onChange: (on) => onTypeToggle?.(type, on),
  }));
}

/** Pedestrians tab rows. One Peds box, TMC only. */
export function pedsTabItems({ atrView = false, pedsAvailable = false, pedsOn = false, onPedsChange } = {}) {
  if (atrView || !pedsAvailable) return [];
  return [{
    id: "peds",
    label: PEDS_FLOW_TYPE_LABEL,
    checked: Boolean(pedsOn),
    disabled: false,
    onChange: (on) => onPedsChange?.(Boolean(on)),
  }];
}
