import type { GridCore } from "../core/gridCore";
import { columnLabel, type Column } from "./column";
import { el, setStyles, textButton } from "../lib/dom";
import { openAnchoredDialog } from "../lib/anchoredDialog";
import type { MachTableLocaleKey } from "../lib/locale";
import { createSelectControl, type SelectControl } from "../lib/selectControl";

type ColumnMenuContext = Pick<
  GridCore<any>,
  "columnModel" | "api" | "getLocaleText" | "gridOptions" | "skeleton"
>;

// Grouped leaves move among their siblings; root leaves move within their pinned pane.
function indexWorkbenchMoves(columns: readonly Column[]) {
  type Position = { index: number; last: boolean };
  const lastByGroup = new Map<Column["parentGroup"] | Column["pinned"], Position>();
  const moves = new Map<Column, Position>();
  for (const column of columns) {
    if (column.hide) continue;
    const key = column.parentGroup ?? column.pinned;
    const previous = lastByGroup.get(key);
    if (previous) previous.last = false;
    const current = { index: previous ? previous.index + 1 : 0, last: true };
    moves.set(column, current);
    lastByGroup.set(key, current);
  }
  return moves;
}

/** @internal The column menu service stays behind the column facade. */
export class ColumnMenuService {
  private panel: HTMLElement | null = null;
  private anchor: HTMLElement | null = null;
  private detachPopup?: (restoreFocus?: boolean) => void;
  private standaloneAnchor: HTMLElement | null = null;
  private searchText = "";
  private selectControls: SelectControl[] = [];

  constructor(private core: ColumnMenuContext) {}

  toggle(column: Column, anchor: HTMLElement): void {
    const wasOpen = this.anchor === anchor;
    this.close();
    if (!wasOpen) this.open(column, anchor);
  }

  openStandalone(anchor?: HTMLElement): void {
    this.close();
    if (!anchor) {
      const rect = this.core.skeleton.root.getBoundingClientRect();
      anchor = this.standaloneAnchor = el("div");
      setStyles(anchor, {
        position: "fixed", left: `${rect.right - 16}px`, top: `${rect.top + this.core.gridOptions.headerHeight}px`,
        width: "1px", height: "1px"
      });
      document.body.appendChild(anchor);
    }
    this.open(null, anchor);
  }

  close(restoreFocus = false): void {
    this.destroySelectControls();
    this.standaloneAnchor?.remove();
    this.standaloneAnchor = this.panel = this.anchor = null;
    const detach = this.detachPopup;
    this.detachPopup = undefined;
    detach?.(restoreFocus);
  }

  destroy(): void {
    this.close();
  }

  private open(column: Column | null, anchor: HTMLElement): void {
    const api = this.core.api;
    const caption = column ? columnLabel(column) : this.core.getLocaleText("columnSettings");
    const panel = el("div", "mach-filter-panel mach-column-panel", {
      role: "dialog", "aria-label": column ? anchor.title : caption
    });
    if (!column) panel.classList.add("mach-column-workbench");

    const title = el("div", "mach-column-panel-title");
    title.textContent = caption;
    panel.appendChild(title);

    const action = (label: MachTableLocaleKey, run: () => void, className = "mach-column-panel-btn") =>
      textButton(className, this.core.getLocaleText(label), () => {
        run();
        if (this.panel === panel) this.close(true);
      });
    if (column) {
      const colId = column.id;
      const appendActions = (...buttons: HTMLButtonElement[]) => {
        const row = el("div", "mach-column-panel-actions");
        row.append(...buttons);
        panel.appendChild(row);
      };
      if (column.sortable) {
        appendActions(
          action("sortAsc", () => api.sorting.setModel([{ colId, direction: "asc" }])),
          action("sortDesc", () => api.sorting.setModel([{ colId, direction: "desc" }])),
          action("clearSort", () => api.sorting.setModel([]))
        );
      }
      appendActions(
        action("pinLeft", () => api.columns.setPinned(colId, "left")),
        action("pinRight", () => api.columns.setPinned(colId, "right")),
        action("clearPin", () => api.columns.setPinned(colId, null))
      );
      appendActions(
        action("autoSize", () => api.columns.autoSize(colId)),
        action("hideColumn", () => api.columns.setVisible(colId, false))
      );
    }

    const listTitle = el("div", "mach-column-panel-subtitle");
    listTitle.textContent = this.core.getLocaleText("columnVisibility");
    panel.append(el("div", "mach-column-panel-divider"), listTitle);

    if (!column) {
      const label = this.core.getLocaleText("search");
      const search = el("input", "mach-column-workbench-search", { type: "search", placeholder: label, "aria-label": label });
      search.value = this.searchText;
      search.addEventListener("input", () => {
        if (this.panel !== panel) return;
        this.searchText = search.value.trim().toLocaleLowerCase();
        this.renderColumnList(list, true);
      });
      panel.appendChild(search);
    }

    const list = el("div", "mach-column-panel-list");
    this.renderColumnList(list, !column);
    panel.appendChild(list);

    const footer = el("div", "mach-filter-footer");
    footer.append(
      action("resetAll", () => api.columns.resetState(), "mach-filter-btn-reset"),
      action("autoSizeAll", () => api.columns.autoSizeAll(), "mach-filter-btn-apply")
    );
    panel.appendChild(footer);

    this.panel = panel;
    this.anchor = anchor;
    this.detachPopup = openAnchoredDialog(panel, anchor, this.core.skeleton.root,
      (focus) => this.close(focus), (target) => this.selectControls.some(control => control.contains(target)),
      () => this.selectControls.some(control => control.close(true)),
      anchor !== this.standaloneAnchor);
    panel.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
  }

  private renderColumnList(list: HTMLElement, workbench: boolean): void {
    const api = this.core.api;
    this.destroySelectControls();
    list.replaceChildren();
    const refresh = () => {
      if (this.panel?.contains(list)) this.renderColumnList(list, workbench);
    };
    const allColumns = this.core.columnModel.getColumns();
    const tools = workbench ? {
      moves: indexWorkbenchMoves(allColumns),
      pins: [
        { value: "", label: this.core.getLocaleText("clearPin") },
        { value: "left", label: this.core.getLocaleText("pinLeft") },
        { value: "right", label: this.core.getLocaleText("pinRight") }
      ]
    } : undefined;
    for (const col of allColumns) {
      if (col.isDetailToggle) continue;
      const name = columnLabel(col);
      if (workbench && this.searchText && !`${name} ${col.id}`.toLocaleLowerCase().includes(this.searchText)) continue;
      const row = el("div", workbench ? "mach-column-workbench-item" : "mach-filter-set-item");
      const label = el("label", "mach-column-workbench-label");
      const checkbox = el("input", undefined, { type: "checkbox" });
      checkbox.checked = !col.hide;
      checkbox.disabled = col.hasCheckbox;
      checkbox.addEventListener("change", () => {
        api.columns.setVisible(col.id, checkbox.checked);
        refresh();
      });
      const text = el("span", "mach-column-workbench-name");
      text.textContent = name;
      text.title = `${name} (${col.id})`;
      label.append(checkbox, text);
      row.appendChild(label);

      if (tools) {
        const pin = createSelectControl({
          ariaLabel: `${name} ${tools.pins[0].label}`,
          options: tools.pins,
          value: col.pinned ?? "",
          classNames: {
            root: "mach-column-workbench-pin-control",
            native: "mach-column-workbench-pin"
          },
          themeSource: this.core.skeleton.root,
          onChange: (value) => {
            api.columns.setPinned(col.id, value === "left" || value === "right" ? value : null);
            refresh();
          }
        });
        pin.trigger.disabled = !col.movable;
        pin.native.disabled = !col.movable;
        this.selectControls.push(pin);
        row.appendChild(pin.el);

        const slot = tools.moves.get(col);
        const position = slot?.index ?? -1;
        const move = (caption: string, next: number, disabled: boolean) => {
          const button = textButton("mach-column-workbench-move", caption, () => {
            api.columns.move(col.id, next);
            refresh();
          });
          button.disabled = disabled || !col.movable;
          return button;
        };
        row.append(move("↑", position - 1, position <= 0), move("↓", position + 1, slot?.last ?? true));
      }
      list.appendChild(row);
    }
  }

  private destroySelectControls(): void {
    for (const control of this.selectControls) control.destroy();
    this.selectControls.length = 0;
  }
}
