import type { GridCore } from "../core/gridCore";
import { el, textButton } from "../lib/dom";
import { formatText, formatTwo } from "../lib/locale";
import { createSelectControl, type SelectControl } from "../lib/selectControl";
import { paginationWindow } from "../lib/paginationWindow";

type PaginationContext = Pick<
  GridCore<any>,
  "eventBus" | "getLocaleText" | "isDisposed" | "gridOptions" | "rowModel" | "skeleton"
>;

function navigationButton(label: string, text: string, action: () => void, kind: string): HTMLButtonElement {
  const button = textButton(`mach-pagination-btn mach-pagination-${kind}`, text, action);
  button.title = label;
  button.setAttribute("aria-label", label);
  return button;
}

/** @internal Pagination DOM ownership stays in Core; the public API delegates through closures. */
export class PaginationBar {
  private barEl: HTMLElement | null = null;
  private totalEl: HTMLElement | null = null;
  private pageEl: HTMLElement | null = null;
  private numberedEl: HTMLElement | null = null;
  private numberedKey = "";
  private sizeControl: SelectControl | null = null;
  private navigation: readonly [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement, HTMLButtonElement] | null = null;
  private jumpInput: HTMLInputElement | null = null;
  private offs: (() => void)[] = [];

  constructor(private core: PaginationContext) {}

  init(): void {
    this.barEl = el("div", "mach-pagination");
    this.barEl.style.display = "none";
    this.barEl.setAttribute("role", "navigation");

    this.totalEl = el("span", "mach-pagination-total");
    this.pageEl = el("span", "mach-pagination-page");
    this.numberedEl = el("span", "mach-pagination-numbers");
    const rm = this.core.rowModel;
    const first = navigationButton(this.core.getLocaleText("pageFirst"), "«", () => rm.setPage(1), "first");
    const prev = navigationButton(this.core.getLocaleText("pagePrev"), "‹", () => rm.setPage(rm.getCurrentPage() - 1), "prev");
    const next = navigationButton(this.core.getLocaleText("pageNext"), "›", () => rm.setPage(rm.getCurrentPage() + 1), "next");
    const last = navigationButton(this.core.getLocaleText("pageLast"), "»", () => rm.setPage(rm.getPageCount()), "last");
    this.navigation = [first, prev, next, last];
    const navigation = el("div", "mach-pagination-navigation");
    navigation.append(first, prev, this.pageEl, this.numberedEl, next, last);
    this.barEl.append(this.totalEl, navigation);

    this.core.skeleton.root.appendChild(this.barEl);
    this.offs.push(
      this.core.eventBus.on("modelUpdated", () => this.refresh()),
      this.core.eventBus.on("paginationChanged", () => this.refresh())
    );
    this.rebuild();
  }

  private createJumpInput(): HTMLInputElement {
    const control = el("span", "mach-pagination-jump");
    const label = this.core.getLocaleText("pageJump");
    const input = el("input", undefined, { inputmode: "numeric", "aria-label": label });
    const submit = () => {
      if (this.jumpInput !== input) return;
      const value = input.value.trim();
      if (/^\d+$/.test(value)) this.core.rowModel.setPage(Number(value));
      input.value = String(this.core.rowModel.getCurrentPage());
    };
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      } else if (event.key === "Escape" && input.value !== input.defaultValue) {
        event.stopPropagation();
        input.value = input.defaultValue;
      }
    });
    control.append(input, navigationButton(label, "↵", submit, "go"));
    this.barEl?.appendChild(control);
    return input;
  }

  private refreshJumpInput(page: number, pageCount: number): void {
    const options = this.core.gridOptions;
    const enabled = pageCount > 1 && (options.paginationShowPageJump ?? options.paginationVariant === "numbered");
    if (!enabled) {
      this.jumpInput?.parentElement?.remove();
      this.jumpInput = null;
      return;
    }
    const input = this.jumpInput ??= this.createJumpInput();
    const current = String(page);
    // Keep a draft while an unrelated render refreshes the pager.
    if (input.defaultValue !== current) input.value = input.defaultValue = current;
  }

  private buildSizeOptions(): void {
    const { paginationPageSizeOptions, paginationPageSize: current, paginationShowSizeSelector } = this.core.gridOptions;
    if (!paginationShowSizeSelector) {
      this.sizeControl?.destroy();
      this.sizeControl = null;
      return;
    }
    if (!this.sizeControl) {
      this.sizeControl = createSelectControl({
        ariaLabel: "page size", options: [], themeSource: this.core.skeleton.root,
        classNames: { root: "mach-pagination-size-control", native: "mach-pagination-size" },
        onChange: (value) => this.core.rowModel.setPageSize(Number(value))
      });
      this.barEl?.insertBefore(this.sizeControl.el, this.jumpInput?.parentElement ?? null);
    }
    const options = paginationPageSizeOptions.includes(current) ? paginationPageSizeOptions
      : [...paginationPageSizeOptions, current].sort((a, b) => a - b);
    this.sizeControl.setOptions(
      options.map((size) => ({ value: String(size), label: formatText(this.core.getLocaleText("perPage"), size) })),
      String(current)
    );
  }

  rebuild(): void {
    if (!this.barEl) return;
    const numbered = this.core.gridOptions.paginationVariant === "numbered";
    if (this.navigation) this.navigation[0].hidden = this.navigation[3].hidden = numbered;
    if (this.pageEl) this.pageEl.hidden = numbered;
    if (this.numberedEl) this.numberedEl.hidden = !numbered;
    if (this.totalEl) this.totalEl.hidden = !this.core.gridOptions.paginationShowTotal;
    this.buildSizeOptions();
    this.refresh();
  }

  private setText(element: HTMLElement | null, text: string): void {
    if (element && element.textContent !== text) element.textContent = text;
  }

  private refreshNavigation(page: number, pageCount: number): void {
    if (this.navigation) {
      const [first, prev, next, last] = this.navigation;
      first.disabled = prev.disabled = page <= 1;
      next.disabled = last.disabled = page >= pageCount;
    }
  }

  private createNumberButton(): HTMLButtonElement {
    const button = navigationButton("", "", () => {
      const retainFocus = document.activeElement === button;
      this.core.rowModel.setPage(Number(button.dataset.page));
      // Reused slots can become a different page when the visible window moves.
      if (retainFocus && document.activeElement === button) {
        this.numberedEl?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
      }
    }, "number");
    return button;
  }

  private refreshNumberedPages(page: number, pageCount: number): void {
    const container = this.numberedEl;
    if (!container) return;
    const jumpLabel = this.core.getLocaleText("pageJump");
    const key = `${page}:${pageCount}:${jumpLabel}`;
    if (this.numberedKey === key) return;
    this.numberedKey = key;
    const items = paginationWindow(page, pageCount);
    while (container.children.length > items.length) container.lastElementChild!.remove();
    items.forEach((item, index) => {
      const button = container.children[index] as HTMLButtonElement | undefined ?? this.createNumberButton();
      const number = typeof item === "number";
      const target = number ? item : item.jumpTo;
      const label = `${jumpLabel} ${target}`;
      this.setText(button, number ? String(target) : "…");
      button.dataset.page = String(target);
      button.title = label;
      button.setAttribute("aria-label", label);
      if (number && target === page) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
      if (!button.parentElement) container.appendChild(button);
    });
  }

  refresh(): void {
    if (!this.barEl || this.core.isDisposed()) return;
    const rm = this.core.rowModel;
    const active = rm.paginationActive;
    const total = rm.getTotalRowCount();
    const visible = active && total > 0;
    this.barEl.style.display = visible ? "" : "none";
    const page = rm.getCurrentPage();
    const pageCount = visible ? rm.getPageCount() : 1;
    const numbered = this.core.gridOptions.paginationVariant === "numbered";
    this.refreshJumpInput(page, pageCount);
    if (!visible) return;

    if (this.totalEl && this.core.gridOptions.paginationShowTotal) {
      this.setText(this.totalEl, formatText(this.core.getLocaleText("paginationTotal"), total));
    }
    this.setText(this.pageEl, formatTwo(this.core.getLocaleText("paginationPage"), page, pageCount));
    if (numbered) this.refreshNumberedPages(page, pageCount);
    this.refreshNavigation(page, pageCount);
    const sizeControl = this.sizeControl;
    if (sizeControl && Number(sizeControl.native.value) !== this.core.gridOptions.paginationPageSize) {
      sizeControl.setValue(String(this.core.gridOptions.paginationPageSize));
      if (!sizeControl.native.value) this.buildSizeOptions();
    }
  }

  destroy(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.sizeControl?.destroy();
    this.sizeControl = null;
    this.navigation = null;
    this.numberedEl = null;
    this.numberedKey = "";
    this.jumpInput = null;
    this.barEl?.remove();
    this.barEl = null;
  }
}
