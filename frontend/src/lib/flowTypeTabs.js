/**
 * All Flow "Flow Type" tabs: Vehicles, and Bikes (ATR) or Bikes and Pedestrians (TMC).
 * Vehicles holds every type except Bikes and Peds. The Bikes tab stays disabled
 * while the study has no bike data (TMC also enables it when Peds files exist).
 */

import { isFlowCompareFile, normalizeClassificationTypeKey } from "./flowCompareCore.js";
import { atrBikesOn, withAtrBikes } from "./atrClassGroups.js";

export const FLOW_TYPE_TABS = [
  { id: "vehicles", label: "Vehicles" },
  { id: "bikes", label: "Bikes" },
];

export const BIKES_AND_PEDS_TAB_LABEL = "Bikes and Pedestrians";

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

/** Vehicles + Bikes (ATR) or Bikes and Pedestrians (TMC), disabled from the data on hand. */
export function flowTypeTabStates({ atrView = false, bikeCount = 0, pedsAvailable = false } = {}) {
  return FLOW_TYPE_TABS.map((tab) => {
    if (tab.id !== "bikes") return { ...tab, disabled: false };
    return {
      ...tab,
      label: atrView ? tab.label : BIKES_AND_PEDS_TAB_LABEL,
      disabled: atrView ? bikeCount === 0 : bikeCount === 0 && !pedsAvailable,
    };
  });
}

/** The wanted tab, or Vehicles when that tab has become disabled. */
export function activeFlowTypeTabId(tabs, wanted) {
  const found = (tabs || []).find((tab) => tab.id === wanted);
  return found && !found.disabled ? found.id : FLOW_TYPE_TABS[0].id;
}

/** Bikes tab rows. TMC lists Bikes types plus Peds. ATR has one Bikes count and no Peds. */
export function bikeTabItems({
  atrView = false,
  bikeTypes = [],
  selectedTypes = [],
  atrBikeKeys = [],
  atrClassGroups = [],
  atrVolumeOn = false,
  pedsAvailable = false,
  pedsOn = false,
  onPedsChange,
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
  return [
    ...bikeTypes.map((type) => ({
      id: type,
      label: type,
      checked: selectedTypes.includes(type),
      disabled: false,
      onChange: (on) => onTypeToggle?.(type, on),
    })),
    ...pedsTabItems({ atrView: false, pedsAvailable, pedsOn, onPedsChange }),
  ];
}

/** One Peds box for the TMC Bikes and Pedestrians tab. ATR never gets this row. */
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
