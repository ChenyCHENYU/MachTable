import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { GridApi, RowDragEndEvent } from "../../packages/core/src/index";

interface Row { id: string; name: string; status: string }
declare global {
  interface Window {
    presentationApi: GridApi<Row>;
    presentationEvents: RowDragEndEvent<Row>[];
    presentationPaints: number;
  }
}
const root = resolve(import.meta.dirname, "../../packages/core");
const fixtureUrl = "http://127.0.0.1:4173/__row-presentation";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.route(fixtureUrl, route => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/@fs${root}/dist/mach-table.css">
      <style>body{margin:48px;background:#f4f7fb;font:14px -apple-system,sans-serif;color:#26303f}h1{font-size:22px;margin:0 0 10px}p{color:#64748b;margin:0 0 24px}#grid{height:440px;border-radius:8px;overflow:hidden;box-shadow:0 8px 28px #1725540c}</style>
      </head><body><h1>生产计划 · 顺序与状态</h1><p>拖动左侧手柄调整顺序 · 条件颜色仅标记需要关注的行</p><div id="grid"></div>
      <script type="module">
      import {createGrid,dragColumn,indexColumn,selectionColumn} from '/@fs${root}/dist/index.js';
      window.presentationEvents=[];
      window.presentationApi=createGrid(document.getElementById('grid'),{
        rowKey:'id',pagination:false,columnLayout:'fit',stripedRows:true,rowSelection:'multiple',
        columnDefs:[dragColumn(),selectionColumn(),indexColumn(),{field:'id',headerName:'计划编号',pinned:'left',width:150},
          {field:'name',headerName:'计划名称',minWidth:220,flex:1},{field:'status',headerName:'计划状态',width:160,pinned:'right'}],
        rowData:Array.from({length:100},(_,i)=>({id:'P'+String(i+1).padStart(4,'0'),name:'生产计划 '+(i+1),status:['已下达','待复核','已完成','草稿'][i%4]})),
        rowStyleRules:[{when:({data})=>data.status==='已下达',tone:'warning'},{when:({data})=>data.status==='待复核',tone:'danger'},{when:({data})=>data.status==='已完成',tone:'success'}],
        onRowDragEnd:event=>window.presentationEvents.push(event)
      });</script></body></html>`
  }));
  await page.goto(fixtureUrl);
  await expect(page.locator('.mach-row[data-id="P0001"]').first()).toBeVisible();
  await expect(page.locator('.mach-row[data-id="P0001"] .mach-row-drag-handle')).toBeVisible();
});

test("row colors span pinned panes, survive selection and clear on refresh/recycling in both themes", async ({ page }) => {
  const row = page.locator('.mach-row[data-id="P0001"]');
  const colors = () => row.evaluateAll(rows => rows.map(element => getComputedStyle(element.querySelector('.mach-cell')!).backgroundColor));
  const light = await colors();
  expect(new Set(light).size).toBe(1);
  expect(light[0]).not.toBe('rgb(255, 255, 255)');
  // Both rows are odd: a status rule must outrank zebra backgrounds in every pane.
  const readBackground = (id: string) => page.locator(`.mach-row[data-id="${id}"] .mach-cell`).first().evaluate(element => getComputedStyle(element).backgroundColor);
  await expect.poll(async () => (await readBackground('P0002')) !== (await readBackground('P0004'))).toBe(true);
  await page.locator('.mach-row[data-id="P0001"] .mach-row-checkbox').check();
  expect((await colors())[0]).not.toBe(light[0]);
  await page.evaluate(() => window.presentationApi.updateOptions({ theme: 'dark' }));
  await expect.poll(async () => (await colors())[0]).not.toBe(light[0]);
  await expect.poll(() => page.locator('.mach-header').evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(16, 26, 46)');
  await page.screenshot({ path: '/private/tmp/machtable-row-colors-dark.png', animations: 'disabled' });
  await page.evaluate(() => window.presentationApi.rows.transact({ update: [{ id: 'P0001', name: '生产计划 1', status: '草稿' }] }));
  await expect(row.first()).not.toHaveClass(/mach-row--styled/);
  await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('.mach-body-viewport--scroll')!;
    viewport.scrollTop = viewport.scrollHeight;
  });
  await expect(page.locator('.mach-row[data-id="P0100"]').first()).toBeVisible();
  await expect(page.locator('.mach-row[data-id="P0100"]').first()).not.toHaveClass(/mach-row--styled/);
  await page.evaluate(() => window.presentationApi.updateOptions({ rowStyleRules: [] }));
  await expect(page.locator('.mach-row--styled')).toHaveCount(0);
});

test("pointer reorder has themed preview and cross-pane indicators and preserves business identities", async ({ page }) => {
  const source = page.locator('.mach-row[data-id="P0001"] .mach-row-drag-handle');
  await source.hover();
  const sourceBox = (await source.boundingBox())!;
  const target = (await page.locator('.mach-row[data-id="P0003"]').first().boundingBox())!;
  await page.mouse.move(sourceBox.x + 12, sourceBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x + 12, target.y + target.height - 5, { steps: 8 });
  await expect(page.locator('.mach-row-drag-preview')).toBeVisible();
  await expect(page.locator('.mach-row-drag-preview')).toHaveText('第 1 行 → 第 3 行');
  await expect(page.locator('.mach-row-drop-indicator:visible')).toHaveCount(3);
  await page.screenshot({ path: '/private/tmp/machtable-row-drag-light.png', animations: 'disabled' });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.presentationApi.rows.getAt(2)?.id)).toBe('P0001');
  expect(await page.evaluate(() => ({ index: window.presentationEvents[0].targetIndex, applied: window.presentationEvents[0].applied }))).toEqual({ index: 2, applied: true });
  await expect(page.locator('.mach-row-drag-preview, .mach-row-drop-indicator')).toHaveCount(0);
  await expect(page.locator('.mach-row[data-id="P0001"]').first()).toHaveAttribute('data-row-tone','warning');
});

test("edge scrolling continues without pointer movement and Escape cancels", async ({ page }) => {
  const source = page.locator('.mach-row[data-id="P0001"] .mach-row-drag-handle');
  await source.hover();
  const handle = (await source.boundingBox())!;
  const viewport = page.locator('.mach-body-viewport--scroll');
  const box = (await viewport.boundingBox())!;
  await page.mouse.move(handle.x + 10, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(handle.x + 10, box.y + box.height - 6, { steps: 6 });
  await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(120);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.mach-row-drag-preview, .mach-row-drop-indicator')).toHaveCount(0);
  expect(await page.evaluate(() => window.presentationEvents.length)).toBe(0);
});

test("keyboard moves keep handle focus and column sort disables automatic ordering", async ({ page }) => {
  const handle = page.locator('.mach-row[data-id="P0001"] .mach-row-drag-handle');
  await handle.click();
  expect(await page.evaluate(() => window.presentationApi.selection.getRows().length)).toBe(0);
  await handle.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => page.evaluate(() => window.presentationApi.rows.getAt(1)?.id)).toBe('P0001');
  await expect(page.locator('.mach-row[data-id="P0001"] .mach-row-drag-handle')).toBeFocused();
  await page.evaluate(() => window.presentationApi.sorting.setModel([{ colId:'id',direction:'asc' }]));
  await expect(handle).toBeDisabled();
  await page.evaluate(() => window.presentationApi.sorting.setModel([]));
  await expect(handle).toBeEnabled();
});

test("native focus restoration cannot scroll pinned viewports independently", async ({ page }) => {
  await page.evaluate(() => {
    const button = ({ value }: { value: unknown }) => {
      const element = document.createElement("button");
      element.textContent = String(value);
      return element;
    };
    window.presentationApi.updateOptions({ columnDefs: [
      { field: "id", pinned: "left", width: 150, cellRenderer: button },
      { field: "name", minWidth: 220, flex: 1 },
      { field: "status", pinned: "right", width: 160, cellRenderer: button }
    ] });
  });
  for (const pane of ["left", "right"]) {
    const target = page.locator(`.mach-body-pane.mach-pane--${pane} .mach-row[data-id="P0005"] button`);
    await expect(target).toBeVisible();
    // Modal focus restoration and scrollIntoView must retain one scroll owner.
    await target.evaluate(element => { element.scrollIntoView({ block: "start" }); element.focus(); });
    await expect(target).toBeFocused();
    expect(await page.locator(`.mach-body-pane.mach-pane--${pane} .mach-body-viewport`).evaluate(element => element.scrollTop)).toBe(0);
  }
  await expect.poll(() => page.locator('.mach-row[data-id="P0005"]').evaluateAll(rows => {
    const tops = rows.map(row => row.getBoundingClientRect().top);
    return Math.max(...tops) - Math.min(...tops);
  })).toBeLessThanOrEqual(1);

  const focused = page.locator('.mach-body-pane.mach-pane--right .mach-row[data-id="P0005"] button');
  const layouts = await page.evaluate(() => {
    const count = window.presentationApi.diagnostics.get().performance.layoutSampleCount;
    document.getElementById("grid")!.style.width = "880px";
    return count;
  });
  await expect.poll(() => page.evaluate(() => window.presentationApi.diagnostics.get().performance.layoutSampleCount))
    .toBeGreaterThan(layouts);
  await expect(focused).toBeFocused();
});

test("horizontal virtualization keeps the focused native header input mounted", async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById("grid")!.style.width = "640px";
    window.presentationApi.updateOptions({
      columnLayout: "normal", rowNumber: false,
      columnDefs: Array.from({ length: 60 }, (_, index) => ({
        colId: `field-${index}`, field: "id", width: 80, headerName: `#${index}`,
        ...(index === 5 && { headerComponent: () => {
          const input = document.createElement("input");
          input.style.width = "48px";
          input.setAttribute("aria-label", "表头草稿");
          return input;
        } })
      }))
    });
  });
  const viewport = page.locator(".mach-body-viewport--scroll");
  await viewport.evaluate(node => { node.scrollLeft = 320; });
  await expect(page.locator('.mach-header-cell[data-col-id="field-0"]')).toHaveCount(0);
  const input = page.getByRole("textbox", { name: "表头草稿" });
  await input.fill("draft");
  const native = (await input.elementHandle())!;
  await native.evaluate(node => (node as HTMLInputElement).setSelectionRange(1, 4));
  await viewport.evaluate(node => { node.scrollLeft = 400; });
  await expect(page.locator('.mach-header-cell[data-col-id="field-2"]')).toHaveCount(0);
  await expect(input).toBeFocused();
  expect(await native.evaluate(node => {
    const input = node as HTMLInputElement;
    return [input.isConnected, input.value, input.selectionStart, input.selectionEnd];
  })).toEqual([true, "draft", 1, 4]);
});

test("a hidden wide grid mounts only fixed panes, then reveals a bounded center window", async ({ page }) => {
  const host = page.locator("#grid");
  const viewport = host.locator(".mach-body-viewport--scroll");
  const centerHeaders = host.locator(".mach-header-pane.mach-pane--center .mach-header-cell--leaf");
  await page.evaluate(() => {
    const grid = document.getElementById("grid")!;
    grid.style.display = "none";
    grid.style.width = "620px";
    window.presentationApi.updateOptions({
      rowNumber: false, columnLayout: "normal", rowSelection: "none",
      columnDefs: [
        { colId: "edge-left", field: "id", pinned: "left", width: 88 },
        ...Array.from({ length: 500 }, (_, index) => ({ colId: `wide-${index}`, field: "id", width: 80 })),
        { colId: "edge-right", field: "id", pinned: "right", width: 88 }
      ]
    });
    window.presentationApi.view.flush();
  });
  await expect(host.locator(".mach-root")).toHaveAttribute("aria-colcount", "502");
  await expect(centerHeaders).toHaveCount(0);
  await expect(viewport.locator(".mach-cell")).toHaveCount(0);

  await host.evaluate(element => element.style.removeProperty("display"));
  const header = (id: string) => host.locator(`.mach-header-cell[data-col-id="${id}"]`);
  await expect(header("wide-0")).toBeVisible();
  await expect(header("edge-left")).toBeVisible();
  await expect(header("edge-right")).toBeVisible();
  expect(await centerHeaders.count()).toBeLessThan(15);
  expect(await viewport.locator(".mach-cell").count()).toBeLessThan(500);

  // Keyboard focus must reveal even a header already mounted by horizontal overscan.
  await header("wide-0").focus();
  for (let step = 0; step < 7; step++) await page.keyboard.press("ArrowRight");
  await expect(header("wide-7")).toBeFocused();
  await expect.poll(() => header("wide-7").evaluate(element => {
    const scroller = document.querySelector<HTMLElement>(".mach-body-viewport--scroll")!;
    const left = scroller.getBoundingClientRect().left;
    const bounds = element.getBoundingClientRect();
    return bounds.left >= left - 1 && bounds.right <= left + scroller.clientWidth + 1;
  })).toBe(true);

  await viewport.evaluate(element => { element.scrollLeft = 8000; });
  await expect(header("wide-0")).toHaveCount(0);
  await expect(header("wide-100")).toBeVisible();
  await expect(header("edge-right")).toBeVisible();
});

test("wide pinned rows and summary follow the body window and keep retained controls", async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById("grid")!.style.width = "640px";
    window.presentationPaints = 0;
    const makeRow = (id: string) => ({ id, name: id, status: "已下达" });
    window.presentationApi.updateOptions({
      rowNumber: false, columnLayout: "normal", showSummary: true,
      pinnedTopRowData: [makeRow("top-1"), makeRow("top-2")],
      pinnedBottomRowData: [makeRow("bottom-1"), makeRow("bottom-2")],
      summaryMethod: ({ colId, values }) => { window.presentationPaints++; return `${colId}: ${values.length}`; },
      columnDefs: [
        { colId: "edge-left", field: "id", pinned: "left", width: 88 },
        ...Array.from({ length: 500 }, (_, index) => ({
          colId: `wide-${index}`, field: "id", width: 80,
          ...(index === 5 && { cellRenderer: ({ value }) => {
            if (value !== "top-1") return String(value);
            const input = document.createElement("input");
            input.style.width = "44px";
            input.setAttribute("aria-label", "固定行草稿");
            return input;
          } })
        })),
        { colId: "edge-right", field: "id", pinned: "right", width: 88 }
      ]
    });
  });
  const viewport = page.locator(".mach-body-viewport--scroll");
  const centerHeaders = page.locator(".mach-header-pane.mach-pane--center .mach-header-cell--leaf");
  const pinnedCenter = page.locator(".mach-pinned-seg--center .mach-cell");
  const summary = page.locator(".mach-footer");
  const footerCenter = summary.locator(".mach-footer-row--center .mach-footer-cell");
  await viewport.evaluate(node => { node.scrollLeft = 320; });
  await expect(centerHeaders.and(page.locator('[data-col-id="wide-0"]'))).toHaveCount(0);
  await expect(pinnedCenter).toHaveCount((await centerHeaders.count()) * 4);
  await expect(footerCenter).toHaveCount(await centerHeaders.count());
  const input = page.getByRole("textbox", { name: "固定行草稿" });
  await input.fill("draft");
  const savedInput = (await input.elementHandle())!;
  const originalCalls = await page.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return window.presentationPaints;
  });
  const laidOut = async (id: string) => {
    const body = page.locator(`.mach-row[data-id="P0001"] .mach-cell[data-col-id="${id}"]`);
    const pinned = page.locator(`.mach-pinned-rows--top .mach-cell[data-col-id="${id}"]`).first();
    const total = summary.getByText(`${id}: 100`, { exact: true });
    await expect(body).toBeVisible();
    await expect(total).toBeVisible();
    const [bodyBox, pinnedBox, totalBox] = await Promise.all([body.boundingBox(), pinned.boundingBox(), total.boundingBox()]);
    expect(pinnedBox?.x).toBeCloseTo(bodyBox!.x, 0);
    expect(totalBox?.x).toBeCloseTo(bodyBox!.x, 0);
  };
  await viewport.evaluate(node => { node.scrollLeft = 400; });
  await expect(centerHeaders.and(page.locator('[data-col-id="wide-2"]'))).toHaveCount(0);
  await expect(input).toBeFocused();
  expect(await savedInput.evaluate(node => [node.isConnected, (node as HTMLInputElement).value])).toEqual([true, "draft"]);
  await viewport.evaluate(node => { node.scrollLeft = 417; });
  await expect.poll(async () => {
    const gridCell = await page.locator('.mach-row[data-id="P0001"] .mach-cell[data-col-id="wide-6"]').boundingBox();
    const total = await summary.getByText("wide-6: 100", { exact: true }).boundingBox();
    return Math.abs(gridCell!.x - total!.x);
  }).toBeLessThan(1);
  await laidOut("wide-6");
  await viewport.evaluate(node => { node.scrollLeft = 32000; });
  await laidOut("wide-401");
  await laidOut("edge-left");
  await laidOut("edge-right");
  await expect(pinnedCenter).toHaveCount((await centerHeaders.count()) * 4);
  await expect(footerCenter).toHaveCount(await centerHeaders.count());
  expect(await centerHeaders.count()).toBeLessThan(16);
  expect(await page.evaluate(() => window.presentationPaints)).toBe(originalCalls);
});

test("a fixed-width grid reuses retained renderers when its observed viewport narrows", async ({ page }) => {
  await page.evaluate(() => {
    document.getElementById("grid")!.style.width = "960px";
    window.presentationPaints = 0;
    window.presentationApi.updateOptions({
      columnLayout: "normal", rowNumber: false,
      columnDefs: Array.from({ length: 60 }, (_, index) => ({
        colId: `value-${index}`, field: "id", width: 80, headerName: `#${index}`,
        cellRenderer: () => { window.presentationPaints++; return "painted"; }
      }))
    });
  });
  const retained = page.locator('.mach-row[data-id="P0001"] .mach-cell[data-col-id="value-1"]');
  const outside = page.locator('.mach-row[data-id="P0001"] .mach-cell[data-col-id="value-13"]');
  const outsideHeader = page.locator('.mach-header-cell--leaf[data-col-id="value-13"]');
  await expect(outside).toHaveText("painted");
  const before = await page.evaluate(async () => {
    // Let initial observer work finish before measuring one width change.
    await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const paints = window.presentationPaints;
    document.getElementById("grid")!.style.width = "810px";
    return paints;
  });
  await expect(outside).toHaveCount(0);
  await expect(outsideHeader).toHaveCount(0);
  await expect(retained).toHaveText("painted");
  expect(await page.evaluate(() => window.presentationPaints)).toBe(before);
  await page.evaluate(() => { document.getElementById("grid")!.style.width = "960px"; });
  await expect(outside).toHaveText("painted");
  await expect(outsideHeader).toHaveText("#13");
  await page.evaluate(() => { window.presentationApi.columns.setWidth("value-0", 320); });
  await expect(outside).toHaveCount(0);
  await expect(outsideHeader).toHaveCount(0);
  await page.evaluate(() => { window.presentationApi.columns.setWidth("value-0", 80); });
  await expect(outside).toHaveText("painted");
  await expect(outsideHeader).toHaveText("#13");
  expect(await page.locator('.mach-body-viewport--scroll').evaluate(viewport => viewport.scrollLeft)).toBe(0);
});
