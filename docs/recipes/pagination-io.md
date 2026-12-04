# 分页 / 导入导出 / 打印 / 水印

表格内置的"完整一套"外围能力：分页器默认开启、CSV/模板下载、CSV 导入、打印、水印——不引第三方依赖，全部可开关。

## 分页器（内置，默认开启）

```ts
createGrid(host, {
  columnDefs,
  rowData,                    // 客户端数据自动本地分页
  // pagination: 默认开启（pageSize 20）
  // 关闭：pagination: false（大数据虚拟滚动场景推荐关闭或用 datasource）
});

// 配置项
createGrid(host, {
  pagination: {
    pageSize: 20,
    pageSizeOptions: [10, 20, 50, 100],
    showTotal: true,            // "共 55 条"
    showPageSizeSelector: true, // "20 条/页" 下拉
    showPageJump: true          // 两页起显示跳页，默认关闭
  }
});
```

## 经典与编号分页

两种模式的总条数都在左侧。默认经典模式保留首页、上一页、「第 n / N 页」、下一页和末页。宽表可使用编号模式，在右侧显示可点击的数字页码、每页条数和跳页。省略号可以跳到相邻的隐藏页，页码数量始终有上限。

```ts
const numberedPagination = { variant: "numbered", pageSize: 10 } as const;
const classicPagination = { variant: "classic" } as const;
```

单表分页配置可以覆盖应用或场景默认值。两种模式都可配置总条数、页长选择器和跳页。编号模式默认在至少两页时显示跳页，经典模式默认关闭。动态切换样式保留当前页和每页条数。

| 规则 | 行为 |
| --- | --- |
| 默认 | **开启**（客户端模式）；`datasource` 无限滚动模式自动关闭 |
| 无数据 | 分页条自动隐藏 |
| 单页数据 | 分页条正常显示（翻页按钮禁用）；`pagination: false` 完全关闭 |
| 翻页 | 经典模式使用首末页按钮，编号模式直接选页。到达边界时禁用对应的翻页按钮，翻页回到页首 |
| 每页条数 | 编号模式回到第 1 页，经典模式保留原页首条记录所在页 |
| 跳到指定页 | 录入页码后按 Enter 或点击确认按钮，Esc 恢复当前页。非法输入不跳转，超出页数时使用最接近的页码 |
| 过滤/排序 | 应用后页码自动收敛到有效范围 |
| 序号列 | 跨页绝对编号（第 2 页首页显示 21） |
| CSV 导出 / 打印 | 客户端完整数据集覆盖全部本地页；服务端分页或无限数据源只包含浏览器已加载的行 |
| 事件 | `paginationChanged: { page, pageSize, pageCount, total, source? }`，提交受控状态时 `source` 为 `"options"` |

API：`api.pagination.setPage(n)` `api.pagination.setPageSize(n)` `api.pagination.getPage()` `api.pagination.getPageCount()` `api.pagination.getTotalRowCount()` `api.pagination.isEnabled()` `api.pagination.setEnabled(bool)`；运行时 `api.updateOptions({ pagination: false })`。

服务端分页可配置 `pagination: { mode: "server", page, pageSize, total, showPageJump: true }`。
在同一次 `api.updateOptions({ rowData, pagination })` 中提交新行和分页。运行时仅修改 `showTotal` 等展示项时，当前页与每页条数会保留。
使用 Vue 或 React 的 [远程列表控制器](/recipes/remote-query) 时，在 `useMachTableQuery` 中传 `showPageJump: true`，继续绑定原有 `bindings` 即可。客户端和服务端共用分页条，只有目标页发生变化时才由跳页控件触发分页。

Vue 和 React 的远程查询会继承应用默认的分页样式。单表可以通过 `createMachTablePreset` 合并查询绑定与分页样式。请求和页码仍由查询工作流管理。

## 导出

```ts
import { downloadFile } from "@agile-team/mach-table";

// 客户端完整数据集跨本地分页导出（含表头、防公式注入、Excel 中文 BOM）
const csv = api.io.exportCsv({ prependBOM: true });
downloadFile("设备清单.csv", csv, "text/csv;charset=utf-8");

// 仅选中行
api.io.exportCsv({ onlySelected: true, prependBOM: true });

// 模板下载：只有表头
downloadFile("导入模板.csv", api.io.exportCsv({ headersOnly: true, prependBOM: true }));
```

服务端分页、顺序加载和随机块模式下，CSV/XLSX/打印均不能代替远程全量导出。[服务端全量导出](/recipes/remote-export)说明如何固定当前查询与选择规则并交给业务后端。

## 导入（CSV → 表格）

```ts
// 模式一：替换全部数据（表头自动映射到列：headerName / field / colId）
api.io.importCsv(csvText);

// 模式二：追加
api.io.importCsv(csvText, { mode: "append" });

// 模式三：走粘贴管线（只写可编辑格、支持撤销、逐格触发 cellValueChanged）
api.io.importCsv(csvText, { mode: "paste" });

// 自定义分隔符（默认逗号）
api.io.importCsv(text, { separator: ";" });
```

配合文件选择：

```html
<input type="file" accept=".csv" id="file" />
```

```ts
document.getElementById("file")!.addEventListener("change", async (e) => {
  const text = await (e.target as HTMLInputElement).files![0].text();
  api.io.importCsv(text);
});
```

数值自动转型（"88" → 88）、空串 → null、表头不识别时按列顺序映射。底层解析器 `parseCsv(text, separator?)` 已导出可独立使用。

## 打印

```ts
api.io.print({ title: "设备清单" });
// 打开新窗口：客户端已加载的过滤/排序数据、可见列、简洁表格样式，自动唤起打印
// 弹窗被拦截时返回 false
```

## 水印

```ts
createGrid(host, {
  watermark: { text: "内部资料 · 张三" }
  // fontSize?: 14, opacity?: 0.06, gap?: 160, angle?: -22, color?: 自动适配暗色
});

// watermark: true → 默认文本 "MachTable"
api.updateOptions({ watermark: { text: "新水印" } });   // 运行时切换
api.updateOptions({ watermark: false });                 // 关闭
```

canvas 平铺斜纹、`pointer-events: none` 不影响任何交互、覆盖表头与表体、暗色主题自动用浅色字。

## 滚动条

Chromium / WebKit 使用 10px 原生轨道、淡主题底色与圆角手柄，悬停主色渐显、按住加深。轨道占用表体空间，不压住末列和末行；内容型表格会计入横向轨道高度，同时遵守 `maxBodyHeight`。Firefox 保留 `scrollbar-width: thin` 与系统滚动条偏好。颜色可调：`--mach-scrollbar-thumb`。页面使用固定工作区时，应让表格撑满分栏并设置 `min-height: 0`，保证横向轨道留在可见的分栏底部。
