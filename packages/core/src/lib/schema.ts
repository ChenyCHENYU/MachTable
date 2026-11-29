import type { ColDef, ColDefGroup, FilterType } from "../types/colDef";

// Keep inferred filters distinguishable from field overrides when consumers copy a definition.
const schemaFilterHint = Symbol();
type SchemaColumn<TData> = ColDef<TData> & { [schemaFilterHint]?: FilterType };

/** An explicit column filter wins. Inherited true retains the schema's type inference. */
export function applySchemaFilterPolicy<TData>(
  column: ColDef<TData>, merged: ColDef<TData>, policy: ColDef<TData>["filter"]
): void {
  const inferred = (column as SchemaColumn<TData>)[schemaFilterHint];
  if (inferred && column.filter === inferred && policy !== undefined && policy !== true) merged.filter = policy;
}

export type GridSchemaFieldType = "string" | "number" | "date" | "select" | "boolean";

export interface SchemaSelectOption {
  label: string;
  value: string | number;
}

export interface GridSchemaField {
  field: string;
  title?: string;
  type?: GridSchemaFieldType;
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  flex?: number;
  pinned?: "left" | "right";
  editable?: boolean;
  sortable?: boolean;
  filterable?: boolean;
  resizable?: boolean;
  hidden?: boolean;
  options?: SchemaSelectOption[];
  format?: "date" | "datetime";
  cellClass?: string | string[];
}

export interface GridSchemaGroup {
  /** Stable ID when a group title can change or be repeated. */
  groupId?: string;
  title: string;
  fields: string[];
}

export interface GridSchema {
  fields: GridSchemaField[];
  groups?: GridSchemaGroup[];
}

function booleanFormatter(p: { value: any }): string {
  if (p.value === true) return "是";
  if (p.value === false) return "否";
  return "";
}

function dateFormatter(format: "date" | "datetime" | undefined): (p: { value: any }) => string {
  return (p) => {
    if (p.value == null || p.value === "") return "";
    const text = p.value instanceof Date ? p.value.toISOString() : String(p.value);
    return format === "datetime" ? text.slice(0, 16).replace("T", " ") : text.slice(0, 10);
  };
}

function selectFormatter(options: SchemaSelectOption[]): (p: { value: any }) => string {
  return (p) => {
    if (p.value == null) return "";
    const hit = options.find((o) => o.value === p.value);
    return hit ? hit.label : String(p.value);
  };
}

function filterForType(type: GridSchemaFieldType): FilterType {
  if (type === "number") return "number";
  if (type === "date") return "date";
  if (type === "select" || type === "boolean") return "set";
  return "text";
}

function applyFieldType(colDef: ColDef<any>, field: GridSchemaField, type: GridSchemaFieldType): void {
  if (field.editable && (type === "number" || type === "date")) colDef.cellEditor = type;
  if (type === "date") {
    colDef.valueFormatter = dateFormatter(field.format);
    return;
  }
  if (type === "boolean") {
    colDef.valueFormatter = booleanFormatter;
    return;
  }
  if (type !== "select") return;
  const options = field.options ?? [];
  colDef.valueFormatter = selectFormatter(options);
  if (!field.editable) return;
  colDef.cellEditor = "select";
  colDef.cellEditorParams = { options };
}

function fieldToColDef(field: GridSchemaField): ColDef<any> {
  const type = field.type ?? "string";
  const filter = filterForType(type);
  const colDef: SchemaColumn<any> = {
    colId: field.field,
    field: field.field,
    headerName: field.title ?? field.field,
    width: field.width,
    minWidth: field.minWidth,
    maxWidth: field.maxWidth,
    flex: field.flex,
    pinned: field.pinned ?? undefined,
    hide: field.hidden ?? false,
    editable: field.editable ?? false,
    filter: field.filterable === false ? false : filter,
    cellClass: field.cellClass
  };
  if (field.sortable != null) colDef.sortable = field.sortable;
  if (field.resizable != null) colDef.resizable = field.resizable;
  if (field.filterable == null) colDef[schemaFilterHint] = filter;
  applyFieldType(colDef, field, type);
  return colDef;
}

export function buildColDefsFromSchema<TData = any>(
  schema: GridSchema
): (ColDef<TData> | ColDefGroup<TData>)[] {
  const byField = new Map(schema.fields.map((f) => [f.field, f]));
  const groups = schema.groups ?? [];
  const groupedFields = new Set(groups.flatMap((group) => group.fields));
  const used = new Set<string>();
  const result: (ColDef<TData> | ColDefGroup<TData>)[] = [];

  for (const field of schema.fields) {
    if (used.has(field.field) || groupedFields.has(field.field)) continue;
    result.push(fieldToColDef(field));
    used.add(field.field);
  }

  for (const group of groups) {
    const children: ColDef<TData>[] = [];
    for (const fieldName of group.fields) {
      const field = byField.get(fieldName);
      if (!field || used.has(fieldName)) continue;
      children.push(fieldToColDef(field));
      used.add(fieldName);
    }
    if (children.length > 0) {
      result.push({ groupId: group.groupId, headerName: group.title, children });
    }
  }

  return result;
}
