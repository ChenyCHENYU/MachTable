import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import type { GridApi } from "../../packages/core/src/index";

declare global { interface Window { numberedPaginationApi: GridApi } }

const core = resolve(import.meta.dirname, "../../packages/core");

test("page jump remains accessible in a narrow server-paged grid", async ({ page }) => {
  const url = "http://127.0.0.1:4173/__pagination-jump";
  const dataUrl = `${url}/orders`;
  const requestedPages: string[] = [];
  await page.route(`${dataUrl}*`, async (route) => {
    const target = new URL(route.request().url()).searchParams.get("page")!;
    requestedPages.push(target);
    await route.fulfill({ json: [{ id: `ORDER-${target}` }] });
  });
  await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <link rel="stylesheet" href="/@fs${core}/styles/mach-table.css">
    <style>#grid{width:260px}</style>
    <form><div id="grid"></div></form>
    <script type="module">
      import { createGrid } from '/@fs${core}/src/index.ts';
      createGrid(document.getElementById('grid'), {
        columnDefs: [{ field: 'id', width: 360 }], rowKey: 'id', rowData: [{ id: 'ORDER-1' }],
        domLayout: 'autoHeight', maxBodyHeight: 180,
        pagination: { mode: 'server', page: 1, pageSize: 20, total: 200, showPageJump: true },
        onPaginationChanged: ({api, page, source}) => {
          if (source === 'options') return;
          fetch('${dataUrl}?page=' + page).then(response => response.json()).then(rows => {
            api.updateOptions({ rowData: rows, pagination: { page, total: 199, showTotal: false } });
          });
        }
      });
    </script>` }));
  await page.goto(url);

  const pagination = page.getByRole("navigation");
  const input = pagination.getByRole("textbox", { name: "跳至页码" });
  const confirm = pagination.getByRole("button", { name: "跳至页码" });
  const orderCell = page.getByRole("gridcell", { name: /^ORDER-/ });
  await expect(input).toHaveValue("1");
  const viewport = page.locator(".mach-body-viewport--scroll");
  await expect.poll(async () => viewport.evaluate((body) => body.scrollWidth > body.clientWidth)).toBe(true);
  const barBox = (await pagination.boundingBox())!;
  const viewportBox = (await viewport.boundingBox())!;
  expect(barBox.y).toBeGreaterThanOrEqual(viewportBox.y + viewportBox.height - 1);
  expect(await pagination.evaluate((bar) => bar.scrollWidth <= bar.clientWidth)).toBe(true);

  await input.fill("7");
  await input.press("Enter");
  await expect(orderCell).toHaveText("ORDER-7");
  await expect(input).toHaveValue("7");
  await expect(pagination.locator(".mach-pagination-total")).toBeHidden();
  await input.fill("bad");
  await input.press("Enter");
  await expect(input).toHaveValue("7");
  await confirm.click();
  expect(requestedPages).toEqual(["7"]);

  await input.fill("99");
  await confirm.click();
  await expect(orderCell).toHaveText("ORDER-10");
  expect(requestedPages).toEqual(["7", "10"]);
});

test("numbered pagination stays bounded and usable in a narrow grid while live presentation changes stay silent", async ({ page }) => {
  const url = "http://127.0.0.1:4173/__numbered-pagination", dataUrl = `${url}/orders`;
  const requestedPages: string[] = [];
  await page.route(`${dataUrl}*`, async route => {
    const target = new URL(route.request().url()).searchParams.get("page")!;
    requestedPages.push(target);
    await route.fulfill({ json: [{ id: `ORDER-${target}` }] });
  });
  await page.route(url, route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
    <link rel="stylesheet" href="/@fs${core}/styles/mach-table.css">
    <style>#grid{width:260px}</style><form><div id="grid"></div></form>
    <script type="module">
      import { createGrid } from '/@fs${core}/src/index.ts';
      window.numberedPaginationApi=createGrid(document.getElementById('grid'), {
        columnDefs:[{field:'id',width:360}],rowKey:'id',rowData:[{id:'ORDER-25000'}],
        domLayout:'autoHeight',maxBodyHeight:180,
        pagination:{variant:'numbered',mode:'server',page:25000,pageSize:20,total:1000000,showPageJump:true},
        onPaginationChanged:({api,page,source})=>{
          if(source==='options')return;
          fetch('${dataUrl}?page='+page).then(response=>response.json()).then(rows=>{
            api.updateOptions({rowData:rows,pagination:{page,total:1000000}});
          });
        }
      });
    </script>` }));
  await page.goto(url);
  const pagination = page.getByRole("navigation");
  const numbered = pagination.locator("button").filter({ hasText: /^\d+$/ });
  const current = pagination.locator('[aria-current="page"]');
  await expect(current).toHaveText("25000");
  expect(await numbered.count()).toBeLessThanOrEqual(7);
  await expect(pagination).toBeInViewport({ ratio: 1 });
  expect(await pagination.evaluate(bar => bar.scrollWidth <= bar.clientWidth)).toBe(true);
  for (const button of await numbered.all()) await expect(button).toBeInViewport({ ratio: 1 });
  const viewport = page.locator(".mach-body-viewport--scroll");
  expect(await viewport.evaluate(body => body.scrollWidth > body.clientWidth)).toBe(true);
  const barBox = (await pagination.boundingBox())!, viewportBox = (await viewport.boundingBox())!;
  expect(barBox.y).toBeGreaterThanOrEqual(viewportBox.y + viewportBox.height - 1);

  await pagination.locator(".mach-pagination-prev").click();
  await expect(page.getByRole("gridcell", { name: /^ORDER-/ })).toHaveText("ORDER-24999");
  const input = pagination.getByRole("textbox", { name: "跳至页码" });
  await input.fill("42"); await input.press("Enter");
  await expect(page.getByRole("gridcell", { name: /^ORDER-/ })).toHaveText("ORDER-42");
  expect(requestedPages).toEqual(["24999", "42"]);
  await page.evaluate(() => window.numberedPaginationApi.updateOptions({ pagination: { variant: "classic" } }));
  await expect(pagination.locator(".mach-pagination-page")).toContainText("42 / 50000");
  await page.evaluate(() => window.numberedPaginationApi.updateOptions({ pagination: { variant: "numbered" } }));
  await expect(current).toHaveText("42");
  await expect(input).toHaveValue("42");
  expect(requestedPages).toEqual(["24999", "42"]);
  expect(await pagination.evaluate(bar => bar.scrollWidth <= bar.clientWidth)).toBe(true);
});
