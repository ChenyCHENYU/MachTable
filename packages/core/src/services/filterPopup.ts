import { FILTER_MATCHES } from "../lib/filterMatches";
import type { GridCore } from "../core/gridCore";
import type { Column } from "./column";
import type {
  ColumnFilter,
  DateFilterMatch,
  NumberFilterMatch,
  TextFilterMatch
} from "../types/colDef";
import { el, textButton } from "../lib/dom";
import { HeaderPopup } from "./headerPopup";
import { matchLocaleKey } from "../lib/locale";

type FilterPopupContext = Pick<
  GridCore<any>,
  "applyColumnFilter" | "readCellValue" | "getLocaleText" | "rowModel" | "skeleton"
>;

type ConditionFilterType = "text" | "number" | "date";
type ConditionMatch = TextFilterMatch | NumberFilterMatch | DateFilterMatch;
type ReadFilter = () => ColumnFilter | null;
type Condition = Exclude<ColumnFilter, { type: "set" }>["conditions"][number];

function isBlankMatch(match: string): boolean {
  return match === "blank" || match === "notBlank";
}

/** @internal Filter popup state stays with its owning grid. */
export class FilterPopupService extends HeaderPopup {
  constructor(private core: FilterPopupContext) { super(); }

  protected open(column: Column, anchor: HTMLElement): void {
    const filter = this.core.rowModel.getFilterModel()[column.id] ?? null;
    const type = filter?.type ?? column.filterType;
    const panel = el("div", "mach-filter-panel", { role: "dialog", "aria-label": anchor.title });

    const apply = (next: ColumnFilter | null) => {
      this.core.applyColumnFilter(column, next);
      if (panel.isConnected) this.close(true);
    };
    const readFilter = type === "set"
      ? this.buildSetBody(panel, column, filter)
      : this.buildConditionBody(panel, type, filter, apply);

    const footer = el("div", "mach-filter-footer");
    footer.append(
      textButton("mach-filter-btn-reset", this.core.getLocaleText("reset"), () => apply(null)),
      textButton("mach-filter-btn-apply", this.core.getLocaleText("apply"), () => apply(readFilter()))
    );
    panel.appendChild(footer);

    this.mount(panel, anchor, this.core.skeleton.root);
  }

  private buildConditionBody(
    panel: HTMLElement,
    type: ConditionFilterType,
    filter: ColumnFilter | null,
    apply: (filter: ColumnFilter | null) => void
  ): ReadFilter {
    const model = filter?.type === type ? filter : null;
    const body = el("div", "mach-filter-body");
    panel.appendChild(body);
    const conditions = model?.conditions.length ? model.conditions : [undefined];
    const readers = conditions.map((entry, index) => {
      if (index) body.append(model?.operator === "or" ? "OR" : "AND");
      return this.appendCondition(body, type, entry);
    });
    const read = (): ColumnFilter | null => {
      const conditions = readers.map(reader => reader()).filter(Boolean);
      return conditions.length ? { ...model, type, conditions } as ColumnFilter : null;
    };
    body.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
      // Closing restores focus to the trigger. Enter must not activate it again.
      event.preventDefault();
      apply(read());
    });
    return read;
  }

  private appendCondition(body: HTMLElement, type: ConditionFilterType, existing?: Condition) {
    const match = existing?.match ?? (type === "text" ? "contains" : "equals");
    const { el: control, native: select } = this.createConditionSelect(type, match);
    const input = el("input", "mach-filter-input", { type });
    const end = el("input", "mach-filter-input mach-filter-input--second", { type });
    const fill = (input: HTMLInputElement, value?: number | string) => {
      if (value != null) input.value = type === "date" ? String(value).slice(0, 10) : String(value);
      return input.value;
    };
    const first = fill(input, existing?.value);
    const last = fill(end, existing && "value2" in existing ? existing.value2 : undefined);
    const update = () => {
      input.style.display = isBlankMatch(select.value) ? "none" : "";
      end.style.display = select.value === "inRange" ? "" : "none";
    };
    update();
    select.addEventListener("change", update);
    body.append(control, input, end);
    // Date inputs may show only the calendar portion of a saved timestamp.
    return () => existing && select.value === match && first === input.value && last === end.value
      ? existing : this.readCondition(type, select.value, input.value, end.value);
  }

  private createConditionSelect(type: ConditionFilterType, current: ConditionMatch) {
    return this.select({
      ariaLabel: "Filter condition",
      options: FILTER_MATCHES[type].map((match) => ({
        value: match,
        label: this.core.getLocaleText(matchLocaleKey(match))
      })),
      value: current,
      classNames: {
        root: "mach-filter-select-control",
        native: "mach-filter-select",
        trigger: "mach-filter-select-trigger",
        value: "mach-filter-select-value",
        caret: "mach-filter-select-caret",
        listbox: "mach-filter-listbox",
        option: "mach-filter-listbox-option"
      },
      themeSource: this.core.skeleton.root
    });
  }

  private buildSetBody(panel: HTMLElement, column: Column, filter: ColumnFilter | null): ReadFilter {
    const params = column.colDef.filterParams;
    const values = new Set(params?.values);
    if (!params?.values) {
      const nodes = this.core.rowModel.getAllNodes();
      const cap = Math.min(nodes.length, params?.maxValues ?? 500);
      for (let i = 0; i < cap; i++) values.add(this.core.readCellValue(nodes[i], column) ?? null);
    }

    const restored = filter?.type === "set" ? filter : null;
    const selected = new Set(restored?.values ?? values);
    // Remote pages and capped samples are not the whole domain.
    for (const value of selected) values.add(value);
    let changed = false;

    const search = el("input", "mach-filter-input mach-filter-input--search");
    search.type = "text";
    search.placeholder = this.core.getLocaleText("search");

    const list = el("div", "mach-filter-set-list");

    const renderList = (query: string) => {
      list.textContent = "";
      const q = query.trim().toLowerCase();
      for (const v of values) {
        const text = v == null ? this.core.getLocaleText("emptySetLabel") : String(v);
        if (q && !text.toLowerCase().includes(q)) continue;
        const label = el("label", "mach-filter-set-item");
        const cb = el("input");
        cb.type = "checkbox";
        cb.checked = selected.has(v);
        cb.addEventListener("change", () => {
          changed = true;
          if (cb.checked) selected.add(v);
          else selected.delete(v);
        });
        const span = el("span");
        span.textContent = text;
        label.append(cb, span);
        list.appendChild(label);
      }
    };

    search.addEventListener("input", () => renderList(search.value));
    renderList("");

    const body = el("div", "mach-filter-body mach-filter-body--set");
    body.append(search, list);
    panel.appendChild(body);
    // Selection belongs to the popup, including values hidden by the search.
    return () => {
      if (!changed) return restored;
      return selected.size && selected.size < values.size ? { type: "set", values: [...selected] } : null;
    };
  }

  private readCondition(type: ConditionFilterType, match: string, raw: string, end: string) {
    if (isBlankMatch(match)) return { match };
    if (raw === "") return null;
    const value = type === "number" ? Number(raw) : raw;
    if (match !== "inRange") return { match, value };
    const value2 = type === "number" ? Number(end || raw) : end || raw;
    return { match, value, value2 };
  }
}
