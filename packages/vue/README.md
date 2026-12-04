<p align="center">
  <img src="https://raw.githubusercontent.com/ChenyCHENYU/MachTable/main/assets/mach-table-logo.svg" alt="MachTable" width="760" />
</p>

# @agile-team/mach-table-vue

MachTable 的官方 Vue 3 适配包。一个依赖即可获得 Core、泛型 `<MachTable>`、原生 slots、应用/路由配置、按需工作流、异步组件边界和自动生命周期清理。

按 key 切换表格场景时，`useMachTable()` / `useMachTableController()` 会重新绑定当前实例并等待其就绪。模板中的行拖拽事件使用 `@row-drag-end="handleRowDragEnd"`，也可在 `v-bind` 配置对象中传入 `onRowDragEnd`。

不传 `preset` 默认主列表 `list`；小明细只加 `preset="detail"`，保留序号、纯文字表头、默认只读、不分页，按内容收起，表体超过 330px 后虚拟滚动。主题与密度继续共享，无需先写配置文件。

```bash
pnpm add @agile-team/mach-table-vue
```

应用入口只引入一次样式：

```ts
import "@agile-team/mach-table-vue/styles.css";
```

## 局部接入

```vue
<script setup lang="ts">
import { h, ref } from "vue";
import {
  MachTable,
  defineVueColumns
} from "@agile-team/mach-table-vue";

interface Row { id: string; name: string; status: "enabled" | "disabled" }
const rows = ref<Row[]>([{ id: "1", name: "MachTable", status: "enabled" }]);
const columns = defineVueColumns<Row>([
  { field: "name", flex: 1, editable: true },
  {
    field: "status",
    headerName: "状态",
    render: (row) => h("span", { class: `status-${row.status}` }, row.status === "enabled" ? "启用" : "停用")
  }
]);
</script>

<template>
  <div style="height: 520px">
    <MachTable
      :row-data="rows"
      :column-defs="columns"
      row-key="id"
    />
  </div>
</template>
```

默认 `list` 显示序号和内置分页，可通过 `:row-number="false"`、`:pagination="false"` 分别关闭。需要定制序号时直接声明 `indexColumn()`。

分页总数统一靠左；`:pagination="{ variant: 'numbered' }"` 提供最多七槽的数字页码与省略号跳转，默认显示跳页输入框，可用 `showPageJump: false` 关闭。默认 `classic` 保留原有翻页按钮，切换样式保留当前页和页长。见[分页配置](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/pagination-io.md)。

本地表格需要实时更新批量操作或合计时，使用 `useMachTable<Row>({ selection: true })`，通过 `table.selectedRows.value` 读取当前勾选的行。只需在按钮点击时读取可用 `table.api.value?.selection.getRows()`。服务端跨页选择使用 `/workflows` 的 `useMachTableQuery()`。见[行选择](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/selection.md)。

列省略 `width` 时按表头和有界的数据样本测宽，优先覆盖当前页。宽表可横向滚动，表头和单元格默认居中，单列可用 `align` 或 `headerAlign` 覆盖。

固定高度的分栏只需给表格父容器提供可用高度，横向滚动条和分页都保留在表格内。随行数展开时使用 `dom-layout="autoHeight"`。

宽表配置 `pinned-top-row-data`、`pinned-bottom-row-data` 或 `show-summary` 后，会自动跟随正文列窗口。见[固定行与合计](https://github.com/ChenyCHENYU/MachTable/blob/v0.42.6/docs/recipes/pinned-rows.md)。

后端同时返回列和行时，可以一次替换查询结果。接口返回字段 Schema 时使用 `buildColDefsFromSchema()`，省略的排序、调宽和筛选策略沿用表格列默认值。只刷新数据时复用列定义。见[动态报表](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/schema-driven.md)。

业务列优先用 `defineVueColumns()` 的 `render(row, index, params)` 返回 VNode；它保留 Vue 应用上下文、支持原位刷新，并遵循全局、表格和单列对齐配置。复杂页面编排仍可使用 `#cell-*` 具名插槽，具名插槽会显式覆盖同列 `render`。常规场景只需列、数据与场景选择。业务确有较多实例参数时，可用一次 `v-bind="tableConfig"` 注入；`rowData`、`columnDefs` 和实例 `ref` 保持显式，便于看清数据来源。

`defineVueTableConfig({ rowData: rows, columnDefs })` 可从已有类型的行数据推断内联 `render`，分组子列也保留整行类型。已知字段使用同一入口的 `createColumnHelper<Row>()`，其 `accessor()` 同时检查字段路径和值类型，并支持 Vue `render`；`display()` 和 `group()` 也保留对应类型，不增加运行时包装。共享外观配置使用 `satisfies MachTableVueProps` 保留窄类型，随后与业务数据组合。见 [Vue 类型配置](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/vue.md)。

同名插槽的内容或函数替换会更新对应 Vue 内容，不要求重新传列或调用刷新；稳定插槽的响应式更新不会重建正在编辑的输入。查询与组合控制器也统一归属当前作用域，首次请求中同步退出页面会立即取消并清理监听。

`useMachTableQuery()` 返回的 `bindings.pagination` 保留完整服务端分页类型，无需再判断是否为布尔值。查询继续存续、表格实例被替换时，会恢复查询当前的排序与筛选条件，包含空值和手动模式，不额外请求。明确传入 `query` 的 Vue Controller 可直接访问非空的 `controller.query`；外部 `loading: false` 不会掩盖正在进行的远程查询。

未声明 `#loading` / `#empty` 时直接使用 Core 的主题色数据条动效与插画空态；减少动画设置下静止展示。需要品牌化时再提供 slot，无需每页重复维护状态组件。

可见单元格编辑在用户点击对勾/取消或执行 Enter、Escape、Tab 键盘命令前保持挂载，焦点变化和中文输入法组合输入不会提前提交。超宽输入随可见分区定位，横滚与调宽保留焦点；完全离开虚拟视区时按[编辑释放规则](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/editing.md)处理。整行事务请设置 `edit-type="fullRow"` 并增加 `rowActionsColumn()`，该操作列会自动切换编辑、保存和取消状态。

粘贴、清空和填充会复用相同的列与整行校验配置。`useMachTableEditing()` 将保存结果与提交时的实例和行数据关联，重挂载或替换数据后，旧请求的结果、错误与冲突不会影响新记录。

## 全局接入

表格页面较多时，全局注册一次，页面模板直接使用 `<MachTable>`：

```ts
import { createApp } from "vue";
import { MachTablePlugin } from "@agile-team/mach-table-vue";

createApp(App).use(MachTablePlugin).mount("#app");
```

需要减少首屏代码时改用异步全局插件：

```ts
import AsyncMachTablePlugin, { preloadMachTable } from "@agile-team/mach-table-vue/async";

app.use(AsyncMachTablePlugin);
void preloadMachTable(); // 可选：路由 hover 时预取
```

只有项目存在统一差异时，再增加一个可选配置文件：

```ts
// src/config/mach-table.config.ts
import { createMachTablePreset, defineMachTableConfig } from "@agile-team/mach-table-vue";

export default defineMachTableConfig({
  defaults: { theme: "auto", size: "compact", stripedRows: true },
  presets: {
    detail: createMachTablePreset("detail", { maxBodyHeight: 240 })
  }
});
```

有配置时再传给 `app.use(MachTablePlugin, machTableConfig)`。已有同名自定义 preset 完整优先；要继承内置场景后改差异，使用上面的 composer。布局或路由可用 `provideMachTableConfig()` 叠加公共约定，单表 props 始终最高优先级。

用 `grid-class-name` 为单表绑定项目样式，再覆写 `--mach-*` 主题变量。行高和表头高度通过 `rowHeight` / `headerHeight` 配置。详见[主题与密度](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/advanced/theming.md)。

```vue
<MachTable :header-tooltips="{ orderWeight: '客户订单确认的重量（吨）' }" />
```

说明按 `field` 匹配，缺项时按 `colId` 匹配。可绑定来自应用字典的响应式文本映射，单列 `headerTooltip` 优先。

## 同页主表与多张明细

```vue
<MachTable :column-defs="orderColumns" :row-data="orders" row-key="id" />
<MachTable preset="detail" :column-defs="materialColumns" :row-data="basketA" row-key="id" />
<MachTable preset="detail" :column-defs="materialColumns" :row-data="basketB" row-key="id" />
```

场景按用途选择，不随行数变化。业务列可显式 `editable: true`，单表可覆盖 `maxBodyHeight` 等差异；只读默认不替代权限校验。全局 `defaultPreset: false` 或单表 `:preset="false"` 可退出，`detail → list/false` 会回退场景字段。切换列配置仍按原有生命周期重建编辑器，先保存或放弃未提交草稿。详见[场景与配置](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/configuration.md)。

远程页删除后调用 `reload()` 即可按需补查最后有效页。响应行数与总数矛盾时显示可重试的错误。远程控制器的每页条数优先使用 `query` 配置，未指定时继承同表的 `config.pagination`。[远程查询](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/remote-query.md)

需要跳到指定页时，在 `useMachTableQuery` 中启用 `showPageJump: true`。`onSuccess` 保留接口返回的列定义和汇总等扩展字段类型。主从表可用 `:select-on-row-click="false"` 将点行联动和勾选批量独立配置。

## 按需子入口

```ts
import { useMachTableQuery, useMachTableEditing } from "@agile-team/mach-table-vue/workflows";
import { MachTableToolbar } from "@agile-team/mach-table-vue/ui";
import { vueCellRenderer } from "@agile-team/mach-table-vue/adapters";
import { createElementPlusEditors } from "@agile-team/mach-table-vue/editors";
import { createWorkerDataProcessor } from "@agile-team/mach-table-vue/worker";
```

- `/workflows`：请求取消、防过期覆盖、服务端分页、跨页选择、脏数据和冲突保存；`reset()` 清空全部表格过滤且只请求一次。
- `/ui`：可选标准工具栏；需要全局组件时另行 `app.use(MachTableUiPlugin)`，其全局组件类型也只在导入该子入口后生效。
- `/adapters`：自定义 Vue renderer/editor/detail/overlay 桥接。
- `/editors`：可选 Element Plus 编辑器，Element Plus 由宿主注入。
- `/worker`：大型本地过滤/排序的独立 Worker 能力。

该包自动依赖 `@agile-team/mach-table` 并重导出 Core 类型；宿主只需提供 `vue >= 3.2`。

## 行拖拽与条件整行颜色

```ts
import { dragColumn, type GridOptions } from "@agile-team/mach-table-vue";

interface Plan { id: string; name: string; status: string }
const options: GridOptions<Plan> = {
  rowKey: "id",
  columnDefs: [dragColumn(), { field: "name" }, { field: "status" }],
  rowStyleRules: [
    { when: ({ data }) => data.status === "pending", tone: "warning" },
    { when: ({ data }) => data.status === "failed", tone: "danger" },
    { when: ({ data }) => data.status === "done", tone: "success" }
  ]
};
```

状态码由应用定义，包内不识别业务状态。颜色规则取第一条命中结果，未命中时沿用默认样式；支持自定义背景/文字颜色、固定列、明暗主题、选择和虚拟行复用。拖拽提供主题手柄、落点线、位置浮层、边缘滚动、Esc 取消和 Alt + ↑/↓ 移动。扁平外部数据设置 `applyRowDrag: false`，由 `onRowDragEnd` 处理持久化；自动模式先完成移动再发出事件，使用 `targetIndex` 读取最终下标。树、分组及排序等自动模式限制见[完整配方](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/row-presentation.md)。

文档：[Vue 指南](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/vue.md) · [企业接入](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/enterprise-integration.md) · [配置中心](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/configuration.md)

## 按需高级入口（0.34）

仍从本包导入，无需另装高级功能包。普通根入口不加载这些实现或附加 CSS。

| 子路径 | 功能 |
| --- | --- |
| `/workbench` | 高级过滤草稿与应用、修改差异/部分保存/冲突审阅、手动诊断 |
| `/preferences` | 复合身份隔离、CAS、有序写入、历史版本及列 ID/类型迁移报告 |
| `/ordering` | 多行/树移动、防环与业务约束、失败回滚、持久化撤销/重做 |
| `/server-side` | 服务端分组/聚合、route 分页、缓存/刷新/事务及层级选择 |
| `/multi-range` | Ctrl/Cmd 追加范围、格式化复制、校验清空及撤销 |
| `/import` | 有界数据预览、共享同步/异步校验、结构化错误与过期保护 |
| `/business` | 范围与币种/单位分组的本地语义合计 |
| `/analysis` | Pivot、安全公式、柱/折线图和数据表回退 |

```ts
import { mountAdvancedFilterBuilder } from "@agile-team/mach-table-vue/workbench";
import "@agile-team/mach-table-vue/styles/workbench.css";

const filters = mountAdvancedFilterBuilder(host, { api });
// 宿主卸载时调用；表格销毁也会释放工作台。
filters.destroy();
```

服务端分组控件使用 `/styles/server-side.css`，分析与多范围使用 `/styles/workbench.css`。排序、偏好和纯分析计算无需附加 CSS。服务端 Store 按 route 分页，不提供全树任意显示 offset；分析只处理当前已加载数据并显示范围。排序 undo/redo 的 transport 必须一次 CAS 保存 `context.operations` 的完整批次或 `context.plan.after`，只保存首参数无法完整恢复非连续/跨父级位置。

完整示例与限制：[工作台](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/workbench.md) · [排序](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/row-presentation.md) · [企业偏好](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/enterprise-preferences.md) · [服务端 Store](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/server-side-store.md) · [多范围](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/multi-range.md) · [分析](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/analysis.md)。

Source-available © ChenyCHENYU (Agile Team). 任何使用均须事先取得书面授权。详见 [LICENSE](https://github.com/ChenyCHENYU/MachTable/blob/main/LICENSE) 与[授权流程](https://github.com/ChenyCHENYU/MachTable/blob/main/LICENSING.md)。

## 显示策略与本地合计

页面把已准备好的标签与普通格式化函数组合到列上。MachTable 只接收同步函数与普通选项，不持有字典实例、加载服务或订阅协议。异步数据准备与刷新由项目管理。

```ts
import { summarizeRows } from "@agile-team/mach-table-vue/business";

const labels = new Map([["ready", "已就绪"]]);
const statusColumn = {
  field: "status",
  valueFormatter: ({ value }) => labels.get(String(value)) ?? String(value ?? ""),
  valueSerializer: ({ value, target }) =>
    target === "clipboard" ? labels.get(String(value)) ?? value : value
};
const rows = [{ currency: "CNY", unit: "t", amount: 120, completed: 2, planned: 4 }];
const summary = summarizeRows(rows, {
  scope: "page",
  groupBy: row => JSON.stringify([row.currency, row.unit]),
  metrics: [
    { id: "amount", kind: "sum", value: row => row.amount },
    { id: "count", kind: "count" },
    { id: "completion", kind: "ratio", numerator: row => row.completed, denominator: row => row.planned }
  ]
});
```

`/business` 只提供本地语义合计；scope 声明 page/selected/query，实际只处理传入记录。ratio 先汇总分子分母，精确金额可注入 numeric 策略；服务端全量由后端计算。详情见[业务列与合计](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/business-columns.md)。

## 列值与运行边界（自 0.33）

`ColDef.valueParser` 统一编辑、粘贴和导入的规范值；`valueSerializer` 按 clipboard/csv/xlsx 定义输出，沿用已有 `columnTypes` 优先级。排序/过滤读取规范值，可信事务与撤销不重复解析。`api.io.importMatrix()` / `exportMatrix()` 直传类型，完整导入预览从当前包的 `/import` 导入 `createImportPlan()`，不加载到默认入口。

`sum` / `avg` / `min` / `max` 只聚合有限数，空数值集合返回 null，sum/avg 溢出返回 null；`count` 计全部记录，空集合为 0。自定义聚合保留原始输入。分组 ID 区分数字/文本/空值，旧展开路径仅在唯一时迁移，歧义报告错误。超大远程滚动使用有界物理坐标，API、滚轮和交互共用逻辑偏移；应用默认配置的 `dataProcessor` 使用每表工厂。完整边界与升级说明见[升级指南](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/guide/upgrading.md)。

内容测宽和完整表头规则见[列定义](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/api/col-def.md)。状态标签与操作列的配置见[操作列与状态列](https://github.com/ChenyCHENYU/MachTable/blob/main/docs/recipes/action-columns.md)。
