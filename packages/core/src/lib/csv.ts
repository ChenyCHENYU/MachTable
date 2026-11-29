import type { CsvExportParams } from "../types/api";
import { NUMERIC_TEXT } from "./numericText";

/** Plain-text cell output follows JavaScript coercion after the column serializer. */
export function clipboardText(value: any): string { return value == null ? "" : String(value); }

export function csvEscape(value: any, separator: string): string {
  const s = clipboardText(value);
  if (s.includes(separator) || /["\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function sanitizeFormulaCell(value: any): any {
  if (typeof value !== "string" || value === "") return value;
  if (NUMERIC_TEXT.test(value)) return value;
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(value)) return "'" + value;
  return value;
}

/** Headers, selection and value policies are resolved once by the matrix exporter. */
export function buildCsv(rows: readonly (readonly unknown[])[], params: CsvExportParams = {}): string {
  const body = buildDelimited(rows, params.columnSeparator ?? ",", "\r\n", params.protectFormulas ?? true);
  return params.prependBOM ? "\uFEFF" + body : body;
}

export function buildDelimited(
  rows: readonly (readonly unknown[])[], separator: string, lineBreak: string, protectFormulas: boolean
): string {
  const escape = (value: unknown) => csvEscape(protectFormulas ? sanitizeFormulaCell(value) : value, separator);
  return rows.map(row => row.map(escape).join(separator)).join(lineBreak);
}
