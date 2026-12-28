import type { GridCore } from "../core/gridCore";
import { columnLabel, type Column } from "./column";
import { el, setStyles, textButton } from "../lib/dom";
import { HeaderPopup } from "./headerPopup";
import type { MachTableLocaleKey } from "../lib/locale";

type ColumnMenuContext = Pick<
  GridCore<any>,
  "columnModel" | "api" | "getLocaleText" | "gridOptions" | "skeleton"
>;

/** @internal The column menu service stays behind the column facade. */
export class ColumnMenuService extends HeaderPopup {
  private searchText = "";

  constructor(private core: ColumnMenuContext) { super(); }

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

  protected open(column: Column | null, anchor: HTMLElement): void {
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

    this.mount(panel, anchor, this.core.skeleton.root);
  }

  private renderColumnList(list: HTMLElement, workbench: boolean): void {
    const api = this.core.api;
    this.clearControls();
    list.replaceChildren();
    const allColumns = this.core.columnModel.getColumns();
    const tools = workbench ? {
      rows: new Map<Column, { row: HTMLElement; up: HTMLButtonElement; down: HTMLButtonElement }>(),
      moves: this.core.columnModel.indexMoves(),
      pins: [
        { value: "", label: this.core.getLocaleText("clearPin") },
        { value: "left", label: this.core.getLocaleText("pinLeft") },
        { value: "right", label: this.core.getLocaleText("pinRight") }
      ]
    } : undefined;
    // Keep the controls and native focus alive. Only a move changes DOM order.
    const refresh = (reorder = false) => {
      if (!tools || !this.panel?.contains(list)) return;
      tools.moves = this.core.columnModel.indexMoves();
      let cursor = list.firstElementChild;
      for (const col of this.core.columnModel.getColumns()) {
        const controls = tools.rows.get(col);
        if (!controls) continue;
        const { row, up, down } = controls;
        const slot = tools.moves.get(col);
        const first = !col.movable || !slot?.index;
        const last = !col.movable || !slot || slot.last;
        if (first !== up.disabled) up.disabled = first;
        if (last !== down.disabled) down.disabled = last;
        if (reorder && row !== cursor) list.insertBefore(row, cursor);
        cursor = row.nextElementSibling;
      }
    };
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
        const pin = this.select({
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
        row.appendChild(pin.el);

        const slot = tools.moves.get(col);
        const move = (step: number) => {
          const button = textButton("mach-column-workbench-move", step < 0 ? "↑" : "↓", () => {
            const target = tools.moves.get(col);
            if (!target) return;
            api.columns.move(col.id, target.index + step);
            refresh(true);
            (button.disabled ? checkbox : button).focus({ preventScroll: true });
          });
          button.disabled = !col.movable || !slot || (step < 0 ? !slot.index : slot.last);
          return button;
        };
        const up = move(-1), down = move(1);
        tools.rows.set(col, { row, up, down });
        row.append(up, down);
      }
      list.appendChild(row);
    }
  }
}
