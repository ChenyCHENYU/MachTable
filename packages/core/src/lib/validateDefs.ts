import type { ColDef, ColDefOrGroup } from "../types/colDef";
import { isColDefGroup } from "../types/colDef";
import { isSafePath } from "./path";

function hasColumnValue(def: ColDef<any>): boolean {
  return Boolean(
    def.field ||
    def.valueGetter ||
    def.cellRenderer ||
    def.checkboxSelection ||
    def.rowDrag ||
    def.type ||
    def.autoRowSpan ||
    def.rowSpan
  );
}

export function validateColumnDefs(defs: ColDefOrGroup[] | null | undefined): string[] {
  if (!defs?.length) return [];
  const issues: string[] = [];
  const seenIds = new Map<string, number>();
  let leafIndex = 0;

  function validateLeaf(def: ColDef): void {
    const { field, width, minWidth, maxWidth } = def;
    const id = def.colId ?? field ?? `col_${leafIndex}`;
    seenIds.set(id, (seenIds.get(id) ?? 0) + 1);
    if (field && !isSafePath(field)) issues.push(`列 "${id}" field 路径无效，已禁用读写`);
    if (!hasColumnValue(def)) issues.push(`列 "${id}" 既无 field 也无 valueGetter（工具列可忽略）`);
    if (width == null) return;
    if (minWidth != null && width < minWidth) issues.push(`列 "${id}" width(${width}) < minWidth(${minWidth})`);
    if (maxWidth != null && width > maxWidth) issues.push(`列 "${id}" width(${width}) > maxWidth(${maxWidth})`);
  }

  function walk(list: ColDefOrGroup[]): void {
    for (const def of list) {
      if (!isColDefGroup(def)) {
        leafIndex++;
        validateLeaf(def);
      } else if (Array.isArray(def.children) && def.children.length) {
        walk(def.children);
      } else {
        issues.push(`列分组 "${def.headerName ?? def.groupId ?? "?"}" 缺少 children`);
      }
    }
  }

  walk(defs);
  for (const [id, count] of seenIds) {
    if (count > 1) issues.push(`重复的 colId/field "${id}"（${count} 个），请指定唯一 colId`);
  }
  return issues;
}
