// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createGrid, type GridApi, type PaginationConfig } from "../index";
import { paginationWindow } from "../lib/paginationWindow";

interface Row { id: string; name: string }
const fixtures: Array<{ api: GridApi<Row>; host: HTMLElement }> = [];
afterEach(() => { for (const { api, host } of fixtures.splice(0)) { api.destroy(); host.remove(); } });

function rows(count: number, offset = 0): Row[] {
  return Array.from({ length: count }, (_, index) => ({ id: `r${offset + index}`, name: `Order ${offset + index}` }));
}

function mount(total = 250, pagination: PaginationConfig = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const size = pagination.pageSize ?? 10, page = pagination.page ?? 1;
  const data = pagination.mode === "server" ? rows(Math.max(0, Math.min(size, total - (page - 1) * size)), (page - 1) * size) : rows(total);
  const api = createGrid<Row>(host, {
    rowKey: "id", rowNumber: true, columnLayout: "normal",
    columnDefs: [{ field: "id", width: 120 }, { field: "name", width: 160 }],
    rowData: data, pagination: { pageSize: size, total, ...pagination }
  });
  const fixture = { api, host }; fixtures.push(fixture);
  return fixture;
}

function pageButtons(host: HTMLElement): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>(".mach-pagination button")]
    .filter(button => !button.closest("[hidden]") && /^\d+$/.test(button.textContent?.trim() ?? ""));
}

function pageSlots(host: HTMLElement): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>(".mach-pagination button")]
    .filter(button => !button.closest("[hidden]") && /^(?:\d+|[.…·]+)$/.test(button.textContent?.trim() ?? ""));
}

function selectSize(host: HTMLElement, size: number): void {
  host.querySelector<HTMLButtonElement>(".mach-pagination-size-control .mach-select-trigger")!.click();
  const option = [...document.querySelectorAll<HTMLButtonElement>(".mach-select-listbox [role=option]")]
    .find(button => button.textContent === `${size} 条/页`)!;
  expect(option).toBeTruthy(); option.click();
}

describe("pagination window", () => {
  it("shows every page directly when there are at most seven pages", () => {
    for (let count = 1; count <= 7; count++) {
      const expected = Array.from({ length: count }, (_, index) => index + 1);
      expect(paginationWindow(1, count)).toEqual(expected);
      expect(paginationWindow(count, count)).toEqual(expected);
    }
  });

  it.each([
    { page: 1, count: 8, expected: [1, 2, 3, 4, 5, { jumpTo: 6 }, 8] },
    { page: 8, count: 8, expected: [1, { jumpTo: 3 }, 4, 5, 6, 7, 8] },
    { page: 50, count: 100, expected: [1, { jumpTo: 48 }, 49, 50, 51, { jumpTo: 52 }, 100] }
  ])("keeps a seven-slot window at page $page of $count", ({ page, count, expected }) => {
    expect(paginationWindow(page, count)).toEqual(expected);
  });
});

describe("pagination presentation variants", () => {
  it("keeps classic as the default and restores its navigation without changing the page or row numbering", () => {
    const { api, host } = mount(95, { page: 3 });
    const changed = vi.fn(); api.on("paginationChanged", changed);
    expect(host.querySelector(".mach-pagination-page")?.textContent).toContain("3 / 10");
    expect(pageButtons(host)).toHaveLength(0);
    expect(host.querySelector<HTMLElement>('.mach-row[data-index="0"]')?.textContent?.trimStart()).toMatch(/^21/);
    host.querySelector<HTMLButtonElement>(".mach-pagination-next")!.click();
    expect(api.pagination.getPage()).toBe(4);
    expect(api.rows.getAt(0)?.data?.id).toBe("r30");
    changed.mockClear();
    api.updateOptions({ pagination: { variant: "numbered" } });
    expect(pageButtons(host).length).toBeGreaterThan(0);
    expect(api.pagination.getPage()).toBe(4);
    api.updateOptions({ pagination: { variant: "classic" } });
    expect(host.querySelector(".mach-pagination-page")?.textContent).toContain("4 / 10");
    expect(pageButtons(host)).toHaveLength(0);
    expect(api.pagination.getPageSize()).toBe(10);
    expect(changed).not.toHaveBeenCalled();
    host.querySelector<HTMLButtonElement>(".mach-pagination-last")!.click();
    expect(api.pagination.getPage()).toBe(10);
    expect(api.rows.getAt(0)?.data?.id).toBe("r90");
    expect(host.querySelector<HTMLButtonElement>(".mach-pagination-next")!.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>(".mach-pagination-first")!.click();
    expect(api.pagination.getPage()).toBe(1);
    expect(host.querySelector<HTMLButtonElement>(".mach-pagination-prev")!.disabled).toBe(true);
  });

  it("switches server presentation without creating an extra page event or business request", () => {
    const { api, host } = mount(1_000, { mode: "server", page: 8, pageSize: 20 });
    const changed = vi.fn(), request = vi.fn(); api.on("paginationChanged", changed);
    api.on("paginationChanged", event => { if (event.source !== "options") request(event.page, event.pageSize); });
    const before = api.rows.getAt(0)?.data;
    for (const variant of ["numbered", "classic", "numbered"] as const) api.updateOptions({ pagination: { variant } });
    expect(api.pagination.getPage()).toBe(8);
    expect(api.pagination.getPageSize()).toBe(20);
    expect(api.rows.getAt(0)?.data).toBe(before);
    expect(changed).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    const numbered = pageButtons(host).find(button => button.textContent?.trim() === "9")!;
    expect(numbered).toBeTruthy(); numbered.click();
    expect(request).toHaveBeenCalledExactlyOnceWith(9, 20);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(api.rows.getCount()).toBe(20);
    expect(api.rows.getAt(0)?.data).toBe(before);
  });

  it.each(["classic", "numbered"] as const)("retains the %s page-size policy for API and menu changes", variant => {
    for (const change of ["api", "menu"] as const) {
      const { api, host } = mount(250, { variant, page: 9, pageSize: 10 });
      const changed = vi.fn(); api.on("paginationChanged", changed);
      api.pagination.setPageSize(10);
      expect(api.pagination.getPage()).toBe(9);
      expect(changed).not.toHaveBeenCalled();
      if (change === "api") api.pagination.setPageSize(20);
      else selectSize(host, 20);
      expect(api.pagination.getPage()).toBe(variant === "numbered" ? 1 : 5);
      expect(api.rows.getAt(0)?.data?.id).toBe(variant === "numbered" ? "r0" : "r80");
      expect(changed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: variant === "numbered" ? 1 : 5, pageSize: 20 }));
      changed.mockClear();
      for (const size of [0, -1, NaN, Infinity]) api.pagination.setPageSize(size);
      expect(api.pagination.getPageSize()).toBe(20);
      expect(changed).not.toHaveBeenCalled();
    }
  });

  it("honors an explicit controlled server page when numbered page size is reconciled", () => {
    const { api } = mount(1_000, { variant: "numbered", mode: "server", page: 8, pageSize: 10 });
    const changed = vi.fn(); api.on("paginationChanged", changed);
    const accepted = rows(20, 140);
    api.updateOptions({ rowData: accepted, pagination: { page: 8, pageSize: 20, total: 1_000 } });
    expect(api.pagination.getPage()).toBe(8);
    expect(api.pagination.getPageSize()).toBe(20);
    expect(api.rows.getAt(0)?.data).toBe(accepted[0]);
    expect(changed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ page: 8, pageSize: 20, source: "options" }));
  });

  it.each(["classic", "numbered"] as const)("emits one remote %s page-size intent and accepts the supplied page without another request", variant => {
    for (const change of ["api", "menu"] as const) {
      const { api, host } = mount(1_000, { variant, mode: "server", page: 9, pageSize: 10 });
      const request = vi.fn();
      api.on("paginationChanged", event => {
        if (event.source === "options") return;
        request(event.page, event.pageSize);
        api.updateOptions({
          rowData: rows(event.pageSize, (event.page - 1) * event.pageSize),
          pagination: { page: event.page, pageSize: event.pageSize, total: 1_000 }
        });
      });
      api.pagination.setPageSize(10);
      expect(request).not.toHaveBeenCalled();
      if (change === "api") api.pagination.setPageSize(20);
      else selectSize(host, 20);
      expect(request).toHaveBeenCalledExactlyOnceWith(variant === "numbered" ? 1 : 5, 20);
      expect(api.pagination.getPage()).toBe(variant === "numbered" ? 1 : 5);
      expect(api.rows.getCount()).toBe(20);
      expect(api.rows.getAt(0)?.data?.id).toBe(variant === "numbered" ? "r0" : "r80");
    }
  });

  it.each(["client", "server"] as const)("jumps to the nearest hidden boundary from each numbered ellipsis in %s mode", mode => {
    const { api, host } = mount(1_000, { variant: "numbered", mode, page: 50 });
    const request = vi.fn();
    if (mode === "server") api.on("paginationChanged", event => {
      if (event.source === "options") return;
      request(event.page);
      api.updateOptions({ rowData: rows(10, (event.page - 1) * 10), pagination: { page: event.page, total: 1_000 } });
    });
    const changed = vi.fn(); api.on("paginationChanged", changed);
    const labels = () => pageSlots(host).map(button => /^\d+$/.test(button.textContent?.trim() ?? "") ? Number(button.textContent) : "…");
    expect(labels()).toEqual([1, "…", 49, 50, 51, "…", 100]);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe("50");
    pageSlots(host)[1].click();
    expect(api.pagination.getPage()).toBe(48);
    expect(api.rows.getAt(0)?.data?.id).toBe("r470");
    if (mode === "client") {
      expect(host.querySelector<HTMLElement>('.mach-row[data-index="0"]')?.textContent?.trimStart()).toMatch(/^471/);
    }
    expect(changed).toHaveBeenCalledTimes(1);
    api.pagination.setPage(50); changed.mockClear(); request.mockClear();
    pageSlots(host)[5].click();
    expect(api.pagination.getPage()).toBe(52);
    expect(api.rows.getAt(0)?.data?.id).toBe("r510");
    expect(changed).toHaveBeenCalledTimes(1);
    if (mode === "server") expect(request).toHaveBeenCalledExactlyOnceWith(52);
  });

  it("retains keyboard focus on the chosen page as numbered button slots move", () => {
    const { api, host } = mount(1_000, { variant: "numbered", page: 5 });
    const button = pageButtons(host).find(candidate => candidate.textContent === "6")!;
    button.focus();
    button.click();
    const active = host.querySelector<HTMLButtonElement>('[aria-current="page"]');
    expect(api.pagination.getPage()).toBe(6);
    expect(active?.textContent).toBe("6");
    expect(document.activeElement).toBe(active);
  });

  it("bounds huge server totals to seven page slots across the complete navigation range", () => {
    const { api, host } = mount(1_000_000_000_000, { variant: "numbered", mode: "server" });
    const count = api.pagination.getPageCount();
    expect(count).toBe(100_000_000_000);
    for (const requested of [1, 2, 3, 4, count / 2, count - 3, count - 2, count, count + 1]) {
      api.pagination.setPage(requested);
      const current = Math.min(requested, count), numbered = pageButtons(host);
      expect(pageSlots(host).length).toBeLessThanOrEqual(7);
      expect(numbered[0].textContent).toBe("1");
      expect(numbered[numbered.length - 1].textContent).toBe(String(count));
      expect(numbered.filter(button => button.getAttribute("aria-current") === "page")).toHaveLength(1);
      const active = host.querySelector<HTMLButtonElement>('[aria-current="page"]')!;
      expect(active.textContent).toBe(String(current));
      expect(active.getAttribute("aria-label")).toContain(String(current));
      expect(api.rows.getCount()).toBe(10);
    }
  });

  it("renders all pages without a gap when the page count fits in seven slots", () => {
    for (const count of [2, 3, 4, 5, 6, 7]) {
      const { host } = mount(count * 10, { variant: "numbered", mode: "server", page: count });
      expect(pageSlots(host).map(button => Number(button.textContent))).toEqual(
        Array.from({ length: count }, (_, index) => index + 1)
      );
      expect(host.querySelector('[aria-current="page"]')?.textContent).toBe(String(count));
      expect(host.querySelector<HTMLButtonElement>(".mach-pagination-next")!.disabled).toBe(true);
    }
  });

  it("retains a focused clicked page across window shifts without stealing application-owned focus", () => {
    const { api, host } = mount(1_000, { variant: "numbered", page: 4 });
    const outside = host.appendChild(document.createElement("input"));
    const pageFive = () => pageButtons(host).find(button => button.textContent === "5")!;
    pageFive().focus(); pageFive().click();
    expect(api.pagination.getPage()).toBe(5);
    expect(document.activeElement).toBe(host.querySelector('[aria-current="page"]'));
    expect(document.activeElement?.textContent).toBe("5");

    outside.focus(); api.pagination.setPage(4);
    expect(document.activeElement).toBe(outside);
    pageFive().click();
    expect(api.pagination.getPage()).toBe(5);
    expect(document.activeElement).toBe(outside);

    api.pagination.setPage(4);
    api.on("paginationChanged", () => outside.focus());
    pageFive().focus(); pageFive().click();
    expect(api.pagination.getPage()).toBe(5);
    expect(document.activeElement).toBe(outside);
  });

  it("refreshes the rendered row range when only pager reflow changes the body height", () => {
    const { api, host } = mount(1_000, { pageSize: 100 });
    api.updateOptions({ rowHeight: 30, rowBuffer: 0 });
    const viewport = host.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
    Object.defineProperty(viewport, "clientHeight", {
      get: () => host.querySelector<HTMLElement>(".mach-pagination-numbers")?.hidden ? 300 : 90
    });
    api.view.refreshLayout();
    const rendered = () => [...viewport.querySelectorAll<HTMLElement>(".mach-row[data-index]")]
      .map(row => Number(row.dataset.index));
    expect(rendered()).toContain(10);
    const changed = vi.fn(); api.on("paginationChanged", changed);
    api.updateOptions({ pagination: { variant: "numbered" } });
    expect(rendered()).toEqual([0, 1, 2, 3]);
    api.updateOptions({ pagination: { variant: "classic" } });
    expect(rendered()).toContain(10);
    expect(api.pagination.getPage()).toBe(1);
    expect(api.pagination.getPageSize()).toBe(100);
    expect(changed).not.toHaveBeenCalled();
  });

  it("derives automatic jump visibility from the variant while preserving explicit overrides and nested patch ownership", () => {
    const { api, host } = mount(100);
    expect(api.getOption("pagination")).toMatchObject({ variant: "classic", showPageJump: false });
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    api.updateOptions({ pagination: { variant: "numbered" } });
    expect(api.getOption("pagination")).toMatchObject({ variant: "numbered", showPageJump: true });
    expect(host.querySelector(".mach-pagination-jump")).not.toBeNull();
    api.updateOptions({ pagination: { showPageJump: false } });
    api.updateOptions({ pagination: { variant: "classic" } });
    api.updateOptions({ pagination: { variant: "numbered", showPageJump: undefined } });
    expect(api.getOption("pagination")).toMatchObject({ variant: "numbered", showPageJump: false });
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    api.updateOptions({ pagination: { showPageJump: true } });
    api.updateOptions({ pagination: { variant: "classic" } });
    expect(host.querySelector(".mach-pagination-jump")).not.toBeNull();
    api.updateOptions({ pagination: { variant: undefined } });
    expect(api.getOption("pagination")).toMatchObject({ variant: "classic", showPageJump: true });
    api.updateOptions({ pagination: undefined });
    expect(api.getOption("pagination")).toMatchObject({ variant: "classic", showPageJump: false });
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
  });

  it.each(["classic", "numbered"] as const)("handles zero, one and many pages with explicit jump flags in %s", variant => {
    const { api, host } = mount(0, { variant, showPageJump: true });
    expect(host.querySelector<HTMLElement>(".mach-pagination")?.style.display).toBe("none");
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    api.rows.setData(rows(1));
    expect(host.querySelector<HTMLElement>(".mach-pagination")?.style.display).toBe("");
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    expect(host.querySelector<HTMLButtonElement>(".mach-pagination-prev")!.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>(".mach-pagination-next")!.disabled).toBe(true);
    api.rows.setData(rows(40));
    expect(host.querySelector(".mach-pagination-jump")).not.toBeNull();
    api.updateOptions({ pagination: { showPageJump: false } });
    expect(host.querySelector(".mach-pagination-jump")).toBeNull();
    api.updateOptions({ pagination: false });
    expect(host.querySelector<HTMLElement>(".mach-pagination")?.style.display).toBe("none");
  });
});
