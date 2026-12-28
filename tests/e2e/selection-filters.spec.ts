import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { GridApi } from "../../packages/core/src/index";

declare global { interface Window { boundaryApi: GridApi } }
const root = resolve(import.meta.dirname, "../../packages/core");

test("page selection, restored conditions and wide column controls keep their scope", async ({ page }) => {
  const url = "http://127.0.0.1:4173/__selection-filters";
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8">
    <link rel="stylesheet" href="/@fs${root}/dist/mach-table.css">
    <button id="settings">Columns</button><div id="grid" style="height:410px;width:960px"></div>
    <script type="module">
    import {createGrid} from '/@fs${root}/dist/index.js';
    window.boundaryApi = createGrid(document.getElementById("grid"), {
      rowData: Array.from({length:6}, (_,i) => ({id:String(i+1), amount:i+1})),
      rowSelection:"multiple", rowKey:"id", pagination:{pageSize:3}, rowNumber:false,
      columnDefs:[{colId:"sel",checkboxSelection:true},{field:"id"},{field:"amount",filter:"number"}]
    });
    </script>` }));
  await page.goto(url);
  await page.locator(".mach-row-checkbox").first().click();
  await page.evaluate(() => window.boundaryApi.pagination.setPage(2));
  const header = page.locator(".mach-select-all");
  await header.click();
  expect(await page.evaluate(() => window.boundaryApi.selection.getIds())).toEqual(["1", "4", "5", "6"]);
  await header.click();
  expect(await page.evaluate(() => window.boundaryApi.selection.getIds())).toEqual(["1"]);
  await page.evaluate(() => {
    const api = window.boundaryApi;
    api.view.resetInteraction();
    api.filtering.setModel({ amount: { type: "number", operator: "and", conditions: [
      { match: "greaterThan", value: 1 }, { match: "lessThan", value: 4 }
    ] } });
  });
  await page.locator('.mach-header-cell[data-col-id="amount"] .mach-filter-btn').click();
  const inputs = page.locator(".mach-filter-input:visible");
  await expect(inputs).toHaveCount(2);
  await inputs.nth(1).fill("5");
  await inputs.nth(1).press("Enter");
  await expect(page.locator(".mach-filter-panel")).toHaveCount(0);
  expect(await page.evaluate(() => window.boundaryApi.filtering.getModel().amount)).toEqual({
    type: "number", operator: "and", conditions: [{ match: "greaterThan", value: 1 }, { match: "lessThan", value: 5 }]
  });
  await page.evaluate(() => {
    const api = window.boundaryApi;
    api.columns.setDefinitions(Array.from({ length: 500 }, (_, i) => ({ colId: "c" + i, width: 90 })));
    api.columns.openWorkbench(document.getElementById("settings")!);
  });
  const list = page.locator(".mach-column-panel-list");
  await expect(list.locator(".mach-column-workbench-item")).toHaveCount(500);
  const result = await list.evaluate(panel => {
    const rows = Array.from(panel.children);
    const box = rows[250].querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.focus();
    const top = panel.scrollTop;
    box.click();
    return [rows.filter(row => row.isConnected).length, document.activeElement === box, panel.scrollTop === top];
  });
  expect(result).toEqual([500, true, true]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#settings")).toBeFocused();
});
