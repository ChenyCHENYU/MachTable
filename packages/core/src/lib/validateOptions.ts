import { GRID_OPTION_KEYS, GRID_OPTION_KINDS, type GridOptionKey } from "../core/gridOptionMetadata";
import { EVENT_OPTION_KEYS, matchesGridOptionValue } from "../core/gridOptionRuntime";
import type { GridOptions } from "../types/options";
import { normalizeFinite } from "./optionValues";

export type GridValidationCode =
  | "UNKNOWN_OPTION"
  | "INVALID_OPTION_VALUE"
  | "OPTION_CONFLICT"
  | "MISSING_STABLE_ROW_ID";

export interface GridValidationIssue {
  code: GridValidationCode;
  message: string;
  option?: string;
  suggestion?: string;
}

const KNOWN_OPTIONS = new Set<string>([...GRID_OPTION_KEYS, ...EVENT_OPTION_KEYS]);
type ReportIssue = (code: GridValidationCode, option: string, message: string) => void;

function editDistance(a: string, b: string): number {
  const distances = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let row = 1; row <= a.length; row++) {
    let diagonal = distances[0];
    distances[0] = row;
    for (let column = 1; column <= b.length; column++) {
      const above = distances[column];
      distances[column] = Math.min(
        distances[column - 1] + 1,
        above + 1,
        diagonal + (a[row - 1] === b[column - 1] ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return distances[b.length];
}

function closestOption(input: string): string | undefined {
  let closest: string | undefined;
  let distance = Math.max(2, Math.floor(input.length * 0.3)) + 1;
  const normalized = input.toLowerCase();
  for (const candidate of KNOWN_OPTIONS) {
    if (Math.abs(normalized.length - candidate.length) >= distance) continue;
    const next = editDistance(normalized, candidate.toLowerCase());
    if (next < distance) {
      distance = next;
      closest = candidate;
    }
  }
  return closest;
}

function validateIdentityAndLayout(source: Record<string, unknown>, report: ReportIssue): void {
  if (source.rowKey != null && typeof source.rowKey !== "string" && typeof source.rowKey !== "function") {
    report("INVALID_OPTION_VALUE", "rowKey", "rowKey 需要字段路径或主键函数");
  }
  if (source.domLayout === "autoHeight" && source.datasource != null) {
    report("OPTION_CONFLICT", "domLayout", "autoHeight 不支持 datasource");
  }
  validateBlockDatasource(source, report);
}

function validateBlockDatasource(source: Record<string, unknown>, report: ReportIssue): void {
  if (source.datasourceMode !== "block") return;
  if (source.datasource == null) {
    report("OPTION_CONFLICT", "datasourceMode", "datasourceMode='block' requires a datasource");
  }
  if (typeof source.getRowHeight === "function") {
    report("OPTION_CONFLICT", "getRowHeight", "Block rows require fixed rowHeight");
  }
  for (const option of ["masterDetail", "treeData"]) {
    if (source[option] === true) report("OPTION_CONFLICT", option, `Block rows do not support ${option}`);
  }
  if (source.rowKey == null) {
    report("MISSING_STABLE_ROW_ID", "rowKey", "Block rows require a stable rowKey");
  }
}

/** Validate only supplied keys, using the same value rules as runtime patches. */
function validateKnownOptions(source: Record<string, unknown>): GridValidationIssue[] {
  const issues: GridValidationIssue[] = [];
  for (const option of Object.keys(source)) {
    if (!KNOWN_OPTIONS.has(option)) {
      const suggestion = closestOption(option);
      issues.push({
        code: "UNKNOWN_OPTION", option, ...(suggestion ? { suggestion } : {}),
        message: `未知 GridOption "${option}"` + (suggestion ? `，是否指 "${suggestion}"？` : "")
      });
      continue;
    }
    const key = option as GridOptionKey;
    if (!EVENT_OPTION_KEYS.has(key) && !matchesGridOptionValue(key, source[key])) {
      const expected = key === "maxBodyHeight" ? "≥ 1px" : GRID_OPTION_KINDS[key];
      issues.push({ code: "INVALID_OPTION_VALUE", option, message: `${key} 应为 ${expected}` });
    }
  }
  return issues;
}

function validatePagination(source: Record<string, unknown>, report: ReportIssue): void {
  const config = source.pagination;
  if (source.datasource != null && config !== undefined && config !== false) {
    report("OPTION_CONFLICT", "pagination", "datasource 与 pagination 互斥");
  }
  if (!config || typeof config !== "object" || !("mode" in config) || config.mode !== "server") return;
  if (source.rowKey == null) {
    report("MISSING_STABLE_ROW_ID", "rowKey", "服务端分页建议提供 rowKey");
  }
  if ("total" in config && config.total !== undefined && normalizeFinite(config.total, 0) === undefined) {
    report("INVALID_OPTION_VALUE", "pagination.total", "pagination.total 应为非负有限数");
  }
}

/** Runtime validation for JavaScript, JSON/schema driven and dynamic options. */
export function validateGridOptions(options: Partial<GridOptions<any>> | Record<string, unknown>): GridValidationIssue[] {
  const source = options as Record<string, unknown>;
  const issues = validateKnownOptions(source);
  const report: ReportIssue = (code, option, message) => { issues.push({ code, option, message }); };
  validatePagination(source, report);
  if (source.treeData === true && source.masterDetail === true) {
    report("OPTION_CONFLICT", "masterDetail", "treeData 已启用，忽略 masterDetail");
  }
  validateIdentityAndLayout(source, report);
  return issues;
}
