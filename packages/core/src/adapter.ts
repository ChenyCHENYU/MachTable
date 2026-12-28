export { equivalentConfigValue, equivalentGridOption } from "./lib/configurationEquality";
/** Shared cancellation boundary for official adapter workflows. */
export { abortable } from "./lib/abortable";
export { createRemoteSelection } from "./lib/remoteSelection";
export { captureGridSaveTargets } from "./lib/batchSave";
export { revealGridRow, type GridRowRevealOptions } from "./lib/gridRowReveal";
export {
  fetchRemotePage, isRemoteQueryAbort, notifyRemoteQuery, reconcileRemotePageSelection, remotePageSizes, snapshotQueryValue
} from "./lib/remoteQuery";
export type { MachTableQueryBindings, StagedRemotePage } from "./lib/remoteQuery";
export { rowIdFromKey } from "./core/resolveOptions";
export { finiteAtLeast } from "./lib/optionValues";
/** Internal contract consumed by the official Vue and React adapters. */
export { suspendGrid, resumeGrid, readGridCell, writeGridInput, canReplaceGridData } from "./lib/adapterLifecycle";
export type { GridInputCell } from "./lib/adapterLifecycle";
export { beginGridInput } from "./lib/importContext";
export { GRID_OPTION_KEYS, GRID_OPTION_META } from "./core/gridOptionMetadata";
export {
  mergeMachTableConfig,
  normalizeMachTableConfig,
  resolveMachTableGridOptions
} from "./lib/configuration";
export type {
  MachTableOptionExplanation,
  ResolvedMachTableConfig,
  ResolvedMachTableGridOptions
} from "./lib/configuration";
export { createSelectControl } from "./lib/selectControl";
export type {
  SelectControl,
  SelectControlClassNames,
  SelectControlOption,
  SelectControlOptions
} from "./lib/selectControl";
