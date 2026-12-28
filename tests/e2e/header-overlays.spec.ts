import { expect, test, type Locator, type Page } from "@playwright/test";
import { resolve } from "node:path";

const core = resolve(import.meta.dirname, "../../packages/core");

async function expectAnchored(panel: Locator, trigger: Locator, minGap = 1): Promise<void> {
  await expect(panel).toBeVisible();
  const anchor = (await trigger.boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x - anchor.x)).toBeLessThan(3);
  const gap = box.y > anchor.y ? box.y - anchor.y - anchor.height : anchor.y - box.y - box.height;
  expect(gap).toBeGreaterThanOrEqual(minGap);
  expect(gap).toBeLessThan(8);
}

async function openGridDialog(page: Page, short = false, bodyMenus = false, headerHelp = false): Promise<Locator> {
  await page.setViewportSize({ width: 920, height: short ? 400 : 600 });
  const url = "http://127.0.0.1:4173/__header-overlays";
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="/@fs${core}/dist/mach-table.css">
    <style>
      dialog { width: 460px; height: 190px; overflow: visible; transform: translate(38px, 105px) scale(.94); }
      dialog::backdrop { background: #0006; }
    </style>
    <dialog><div id="grid" style="height:160px"></div></dialog>
    <script type="module">
      import {actionsColumn, createGrid} from '/@fs${core}/dist/index.js';
      const dialog = document.querySelector('dialog');
      dialog.showModal();
      const markAction = (action) => () => { dialog.dataset.action = action; };
      const extra = Array.from({ length: ${headerHelp ? 48 : short ? 12 : 0} }, (_, i) => ({ field: 'id', colId: 'extra-' + i, width: 130 }));
      window.testGrid = createGrid(document.getElementById('grid'), {
        rowData: [{ id: 'B' }, { id: 'A' }],
        columnDefs: [{ field: 'id', headerName: '炉号', width: 160, filter: 'text' },
          ...(${headerHelp} ? [{ headerName: '检测记录', children: extra }] : extra),
          ...(${bodyMenus} ? ['menu', 'drawer'].map(overflow => ({
            ...actionsColumn({ max: 0, overflow, width: 72, moreLabel: overflow, drawerTitle: '行操作',
              actions: [{ label: '编辑炉号', onClick: markAction(overflow) }] }),
            colId: overflow
          })) : [])],
        contextMenu: ${bodyMenus},
        getContextMenuItems: () => [{ label: '查阅', action: markAction('context') }, { label: '打开', action: markAction('open') }],
        headerTooltips: ${headerHelp} ? { id: '炉号用于关联炉次和检测记录' } : undefined,
        tooltipComponent: ${bodyMenus} ? ({ value }) => '炉号 ' + value : undefined,
        tooltipShowDelay: 0,
        columnMenu: true, pagination: false
      });
    </script>` }));
  await page.goto(url);
  return page.locator("dialog");
}

test("column tools stay anchored and usable inside a translated modal", async ({ page }) => {
  const dialog = await openGridDialog(page);
  const menuTrigger = dialog.locator(".mach-menu-btn");
  const filterTrigger = dialog.locator(".mach-filter-btn");
  await expect(menuTrigger).toHaveAttribute("title", "炉号 · 列设置");
  await menuTrigger.click();
  const menu = dialog.locator(".mach-column-panel");
  await expectAnchored(menu, menuTrigger);
  await expect(menuTrigger).toHaveAttribute("aria-expanded", "true");
  await menuTrigger.click();
  await expect(menu).toHaveCount(0);
  await menuTrigger.press("Enter");
  const sort = menu.getByRole("button", { name: "升序", exact: true });
  await expect(sort).toBeFocused();
  await sort.press("Enter");
  await expect(menuTrigger).toBeFocused();
  await expect(menuTrigger).toHaveAttribute("aria-expanded", "false");
  const cells = dialog.getByRole("gridcell");
  await expect(cells).toHaveText(["A", "B"]);

  await expect(filterTrigger).toHaveAttribute("title", "炉号 · 筛选");
  await filterTrigger.click();
  const filter = dialog.locator(".mach-filter-panel");
  await expectAnchored(filter, filterTrigger);
  const condition = filter.getByRole("combobox");
  await expect(condition).toBeFocused();
  await condition.click();
  const list = dialog.getByRole("listbox");
  await expectAnchored(list, condition);
  await list.getByRole("option", { name: "等于", exact: true }).click();
  const input = filter.getByRole("textbox");
  await input.fill("B");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(filter).toBeVisible();
  await filter.getByRole("button", { name: "应用" }).click();
  await expect(filterTrigger).toBeFocused();
  await expect(menuTrigger).toHaveAttribute("title", "炉号 · 列设置");
  await expect(cells).toHaveText(["B"]);

  await filterTrigger.click();
  await page.keyboard.press("Escape");
  await expect(filter).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(filterTrigger).toBeFocused();

  await menuTrigger.click();
  await page.evaluate(() => Reflect.get(window, "testGrid").destroy());
  await expect(page.locator(".mach-filter-panel, .mach-select-listbox")).toHaveCount(0);
});

test("short modal column settings leave the button usable and follow horizontal scroll", async ({ page }) => {
  const dialog = await openGridDialog(page, true);
  const trigger = dialog.locator('.mach-header-cell[data-col-id="id"] .mach-menu-btn');
  const menu = dialog.locator(".mach-column-panel");
  const body = dialog.locator(".mach-body-viewport--scroll");
  await trigger.click();
  await expectAnchored(menu, trigger);
  expect(await menu.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await trigger.click();
  await expect(menu).toHaveCount(0);

  await trigger.click();
  const before = (await menu.boundingBox())!.x;
  await body.evaluate((node) => { node.scrollLeft = 50; });
  await expect.poll(async () => (await menu.boundingBox())?.x).toBeLessThan(before - 25);
  await expectAnchored(menu, trigger);
  await body.evaluate((node) => { node.scrollLeft = 450; });
  await expect(menu).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

test("header descriptions use one modal tooltip and leave column tools in control", async ({ page }) => {
  const dialog = await openGridDialog(page, true, false, true);
  const header = dialog.locator('.mach-header-cell[data-col-id="id"]');
  const label = header.locator(".mach-header-label");
  const tooltip = dialog.getByRole("tooltip");
  await label.hover();
  await expect(tooltip).toHaveText("炉号用于关联炉次和检测记录");
  await expect(page.getByRole("tooltip")).toHaveCount(1);
  await expectAnchored(tooltip, header, -1);

  const filter = header.locator(".mach-filter-btn");
  await filter.hover();
  await expect(tooltip).toHaveCount(0);
  await filter.click();
  await expect(dialog.locator(".mach-filter-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.locator(".mach-filter-panel")).toHaveCount(0);

  await dialog.locator('.mach-header-cell[data-col-id="extra-0"]').evaluate(node => {
    (node as HTMLElement).focus({ preventScroll: true });
  });
  await page.keyboard.press("ArrowLeft");
  await expect(header).toBeFocused();
  await expect(tooltip).toHaveText("炉号用于关联炉次和检测记录");
  await expect(header).toHaveAttribute("aria-describedby", /^mach-header-tip/);
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(header).toBeFocused();
  await header.press("Enter");
  await expect(header).toHaveAttribute("aria-sort", "ascending");

  await header.evaluate(node => (node as HTMLElement).blur());
  await label.hover();
  await expect(tooltip).toBeVisible();
  await dialog.locator(".mach-body-viewport--scroll").evaluate(node => { node.scrollLeft = 900; });
  await expect(header).toHaveCount(0);
  await expect(tooltip).toHaveCount(0);
});

test("keyboard reveal preserves the new header tooltip until a subsequent scroll", async ({ page }) => {
  const dialog = await openGridDialog(page, true, false, true);
  const body = dialog.locator(".mach-body-viewport--scroll");
  const header = dialog.locator('.mach-header-cell[data-col-id="id"]');
  await body.evaluate(node => { node.scrollLeft = 55; });
  await dialog.locator('.mach-header-cell[data-col-id="extra-0"]').evaluate(node => {
    (node as HTMLElement).focus({ preventScroll: true });
  });
  await expect.poll(() => body.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press("ArrowLeft");
  await expect(header).toBeFocused();
  await expect.poll(() => body.evaluate(node => node.scrollLeft)).toBe(0);
  // Wait for the native scroll event and the grid's next rendering frame.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const tooltip = dialog.getByRole("tooltip");
  await expect(tooltip).toHaveText("炉号用于关联炉次和检测记录");
  await expectAnchored(tooltip, header, -1);
  await body.evaluate(node => { node.scrollLeft = 20; });
  await expect(tooltip).toHaveCount(0);
  await expect(header).not.toHaveAttribute("aria-describedby");
});

test("column drag preview stays with the pointer inside a scaled native modal", async ({ page }) => {
  const dialog = await openGridDialog(page, true);
  const source = dialog.locator('.mach-header-cell[data-col-id="id"] .mach-header-label');
  const target = dialog.locator('.mach-header-cell[data-col-id="extra-0"]');
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  const x = to.x + to.width / 2 + 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
  try {
    const ghost = dialog.locator(".mach-column-drag-ghost");
    await expect(ghost).toBeVisible();
    await expect.poll(async () => {
      const box = (await ghost.boundingBox())!;
      return Math.max(Math.abs(box.x - x - 12), Math.abs(box.y - y - 12));
    }).toBeLessThan(3);
  } finally {
    await page.mouse.up();
  }
  expect(await page.evaluate(() => Reflect.get(window, "testGrid").columns.getState().slice(0, 2).map(({ colId }: { colId: string }) => colId)))
    .toEqual(["extra-0", "id"]);
  await expect(dialog.locator(".mach-column-drag-ghost")).toHaveCount(0);

  const nextSource = (await target.boundingBox())!;
  const nextTarget = (await source.boundingBox())!;
  await page.mouse.move(nextSource.x + nextSource.width / 2, y);
  await page.mouse.down();
  try {
    await page.mouse.move(nextTarget.x + nextTarget.width / 2 + 2, y, { steps: 8 });
    await expect(dialog.locator(".mach-column-drag-ghost")).toBeVisible();
    await page.evaluate(() => Reflect.get(window, "testGrid").columns.setVisible("extra-3", false));
  } finally {
    await page.mouse.up();
  }
  expect(await page.evaluate(() => Reflect.get(window, "testGrid").columns.getState().slice(0, 2).map(({ colId }: { colId: string }) => colId)))
    .toEqual(["extra-0", "id"]);
  await expect(dialog.locator(".mach-column-drag-ghost")).toHaveCount(0);
});

test("open filter in a modal follows its grid theme and keeps the draft", async ({ page }) => {
  const dialog = await openGridDialog(page);
  await dialog.locator(".mach-filter-btn").click();
  const panel = dialog.locator(".mach-filter-panel");
  const input = panel.getByRole("textbox");
  await input.fill("未提交的炉号");
  const background = (node: Element) => getComputedStyle(node).getPropertyValue("--mach-body-bg").trim();
  const before = await panel.evaluate(background);
  await page.evaluate(() => Reflect.get(window, "testGrid").updateOptions({ theme: "dark" }));
  await expect.poll(() => panel.evaluate(background)).not.toBe(before);
  expect(await panel.evaluate(background)).toBe(await dialog.locator(".mach-root").evaluate(background));
  await expect(input).toHaveValue("未提交的炉号");
  await expect(input).toBeFocused();
});

test("row menus, drawers, context menus and tooltips stay inside their modal", async ({ page }) => {
  const dialog = await openGridDialog(page, false, true);
  const menuTrigger = dialog.getByRole("button", { name: "menu", exact: true }).first();
  const drawerTrigger = dialog.getByRole("button", { name: "drawer", exact: true }).first();
  const actionMenu = dialog.locator(".mach-action-menu");

  await menuTrigger.click();
  await expectAnchored(actionMenu, menuTrigger);
  await expect(actionMenu.getByRole("menuitem", { name: "编辑炉号" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actionMenu).toHaveCount(0);
  await expect(menuTrigger).toBeFocused();
  await menuTrigger.click();
  await actionMenu.getByRole("menuitem", { name: "编辑炉号" }).click();
  await expect(dialog).toHaveAttribute("data-action", "menu");

  await drawerTrigger.click();
  const drawer = dialog.getByRole("dialog", { name: "行操作" });
  await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(drawerTrigger).toBeFocused();
  await drawerTrigger.click();
  await drawer.getByRole("button", { name: "编辑炉号" }).click();
  await expect(dialog).toHaveAttribute("data-action", "drawer");

  const cell = dialog.getByRole("gridcell", { name: "B", exact: true });
  await cell.hover();
  await expect(dialog.getByRole("tooltip")).toHaveText("炉号 B");
  await cell.click({ button: "right" });
  const contextMenu = dialog.getByRole("menu");
  await expect(contextMenu.getByRole("menuitem", { name: "查阅" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(contextMenu.getByRole("menuitem", { name: "打开" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(contextMenu).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await cell.click({ button: "right" });
  await contextMenu.getByRole("menuitem", { name: "查阅" }).click();
  await expect(dialog).toHaveAttribute("data-action", "context");
});
