import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { GridApi } from "../../packages/core/src/index";

declare global {
  interface Window { nativeScrollbarGrid: GridApi; resizeObserverWarnings: string[] }
}
const core = resolve(import.meta.dirname, "../../packages/core");
// Headless Chromium otherwise disables the scrollbar being verified here.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

test("framework hosts keep both scroll axes and pagination inside a clipped split panel", async ({ page, browserName }) => {
  await page.addInitScript(() => {
    window.resizeObserverWarnings = [];
    window.addEventListener("error", event => {
      if (event.message.includes("ResizeObserver loop")) window.resizeObserverWarnings.push(event.message);
    });
  });
  const url = "http://127.0.0.1:4173/__split-panel-scrollbars";
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <link rel="stylesheet" href="/@fs${core}/dist/mach-table.css">
    <style>
      .panel { display: flex; flex-direction: column; width: 480px; height: 240px; }
      .heading { flex: none; height: 44px; }
      .table { flex: 1; overflow: hidden; min-height: 0; }
    </style>
    <section class="panel" id="vue"><div class="heading">主表</div><div class="table"><div class="mach-vue-host"></div></div></section>
    <section class="panel" id="react"><div class="heading">明细</div><div class="table"><div class="mach-react-host"></div></div></section>
    <script type="module">
    import{createGrid}from'/@fs${core}/dist/index.js';
    for(const host of document.querySelectorAll('.mach-vue-host,.mach-react-host')) {
      const grid=createGrid(host,{
        rowKey:'id',rowNumber:false,pagination:{pageSize:25},rowHeight:30,columnLayout:'normal',
        columnDefs:[{field:'id',width:80,pinned:'left'},{field:'name',width:540},{field:'note',width:280}],
        rowData:Array.from({length:50},(_,id)=>({id:String(id),name:'行 '+id,note:'尾列'}))
      });
      if(host.matches('.mach-vue-host')) window.nativeScrollbarGrid=grid;
    }
    </script>` }));
  await page.goto(url);
  for (const framework of ["vue", "react"]) {
    const table = page.locator(`#${framework} .table`);
    const viewport = table.locator(".mach-body-viewport--scroll");
    await expect(table.locator(".mach-pagination")).toBeInViewport({ ratio: 1 });
    const geometry = await viewport.evaluate(element => ({
      grid: element.closest(".mach-root")!.getBoundingClientRect().height,
      panel: element.closest(".table")!.getBoundingClientRect().height,
      x: element.scrollWidth - element.clientWidth,
      y: element.scrollHeight - element.clientHeight,
      gutter: (element as HTMLElement).offsetHeight - element.clientHeight
    }));
    expect(geometry.grid).toBeCloseTo(geometry.panel, 0);
    expect(geometry.x).toBeGreaterThan(0);
    expect(geometry.y).toBeGreaterThan(0);
    if (browserName !== "firefox") expect(geometry.gutter).toBeGreaterThan(0);

    await viewport.hover();
    await page.mouse.wheel(400, 0);
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await viewport.evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await expect(table.locator('.mach-header-cell[data-col-id="note"] .mach-header-label')).toBeInViewport({ ratio: 1 });
  }

  const panel = page.locator("#vue");
  const grid = panel.locator(".mach-root");
  const pager = panel.locator(".mach-pagination");
  await panel.evaluate(element => { element.style.height = "146px"; });
  await expect(grid).toHaveCSS("height", "102px");
  await expect(pager).toBeInViewport({ ratio: 1 });
  await pager.locator(".mach-pagination-next").click();
  await expect.poll(() => page.evaluate(() => window.nativeScrollbarGrid.pagination.getPage())).toBe(2);

  await panel.evaluate(element => { element.style.display = "none"; });
  await expect(grid).toBeHidden();
  await panel.evaluate(element => { element.style.display = ""; });
  await expect(grid).toHaveCSS("height", "102px");
  await expect(pager).toBeInViewport({ ratio: 1 });

  await panel.evaluate(element => { element.style.height = "154px"; });
  await expect(grid).toHaveCSS("height", "110px");
  await panel.evaluate(element => { element.style.height = "146px"; });
  await expect(grid).toHaveCSS("height", "102px");
  await page.evaluate(() => window.nativeScrollbarGrid.rows.setData([]));
  await panel.evaluate(element => { element.style.height = "auto"; });
  await expect(grid).toHaveCSS("height", "120px");
  // Expanding and then shrinking the same mounted grid must not retain a stale floor.
  await panel.evaluate(element => { element.style.height = "208px"; });
  await expect(grid).toHaveCSS("height", "164px");
  await panel.evaluate(element => { element.style.height = "146px"; });
  await expect(grid).toHaveCSS("height", "102px");
  await page.evaluate(() => {
    window.nativeScrollbarGrid.updateOptions({ domLayout: "autoHeight", pagination: false,
      rowData: [{ id: "one", name: "一行", note: "尾列" }] });
  });
  await expect(grid).toHaveClass(/mach-dom-layout--auto-height/);
  const autoHeight = (await page.locator("#vue .mach-vue-host").boundingBox())!.height;
  expect(autoHeight).toBeLessThan(100);
  await page.evaluate(() => window.nativeScrollbarGrid.updateOptions({ domLayout: "normal", pagination: true }));
  await expect(grid).toHaveCSS("height", "102px");
  await expect(pager).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await page.evaluate(() => window.resizeObserverWarnings)).toEqual([]);
});

for (const pinned of [false, true]) {
  test(`native horizontal scrolling preserves the last auto-height row ${pinned ? "with" : "without"} frozen panes`, async ({ page, browserName }) => {
    const url = "http://127.0.0.1:4173/__native-scrollbars";
    await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
      <link rel="stylesheet" href="/@fs${core}/dist/mach-table.css">
      <style>#grid{width:480px;height:auto}</style><div id="grid"></div>
      <script type="module">
      import{createGrid}from'/@fs${core}/dist/index.js';
      window.nativeScrollbarGrid=createGrid(document.getElementById('grid'),{
        rowKey:'id',rowNumber:false,pagination:false,domLayout:'autoHeight',rowHeight:30,
        defaultColDef:{sortable:false,filter:false,suppressColumnMenu:true},
        columnDefs:[${pinned ? "{field:'id',colId:'left',headerName:'L',pinned:'left',width:80}," : ""}
          {field:'name',headerName:'名称',width:900}${pinned ? ",{field:'id',colId:'right',headerName:'R',pinned:'right',width:80}" : ""}],
        rowData:[{id:'0',name:'第一行'},{id:'1',name:'最后一行'}]
      });
      </script>` }));
    await page.goto(url);
    const viewport = page.locator(".mach-body-viewport--scroll");
    const metrics = () => viewport.evaluate(element => {
      const last = element.querySelector<HTMLElement>('.mach-row[data-id="1"]')!;
      const body = element.closest(".mach-body")!;
      return {
        body: body.getBoundingClientRect().height,
        gutter: (element as HTMLElement).offsetHeight - element.clientHeight,
        lastBottom: last.getBoundingClientRect().bottom,
        visibleBottom: element.getBoundingClientRect().top + element.clientHeight,
        y: getComputedStyle(element).overflowY,
        scrollTop: element.scrollTop
      };
    });
    const visibleLastRow = async () => {
      await expect.poll(async () => {
        const result = await metrics();
        return result.lastBottom <= result.visibleBottom + 1;
      }).toBe(true);
    };
    await visibleLastRow();
    if (browserName !== "firefox") expect((await metrics()).gutter).toBeGreaterThan(0);
    expect((await metrics()).body).toBe(60 + (await metrics()).gutter);

    for (let trial = 0; trial < 3; trial++) {
      await page.evaluate(() => window.nativeScrollbarGrid.columns.setWidth("name", 100));
      await expect.poll(async () => (await metrics()).body).toBe(60);
      await visibleLastRow();
      await page.evaluate(() => window.nativeScrollbarGrid.columns.setWidth("name", 900));
      await visibleLastRow();
      const expected = 60 + (await metrics()).gutter;
      for (let frame = 0; frame < 3; frame++) {
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
        expect((await metrics()).body).toBe(expected);
      }
    }

    await page.evaluate(() => window.nativeScrollbarGrid.updateOptions({ maxBodyHeight: 60 }));
    await expect.poll(async () => (await metrics()).body).toBe(60);
    if ((await metrics()).gutter > 0) {
      expect((await metrics()).y).toBe("auto");
      await page.evaluate(() => window.nativeScrollbarGrid.view.scrollToRow(1, "bottom"));
      await visibleLastRow();
    }
    await page.evaluate(() => window.nativeScrollbarGrid.updateOptions({ maxBodyHeight: 80 }));
    await visibleLastRow();
    expect((await metrics()).scrollTop).toBe(0);
    await page.evaluate(() => window.nativeScrollbarGrid.rows.setData([]));
    await expect(page.getByText("暂无数据", { exact: true })).toBeVisible();
    await expect(page.locator(".mach-body")).toHaveCSS("height", "0px");
  });
}
