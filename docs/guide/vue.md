# Vue 3 接入

`@agile-team/mach-table-vue` 要求 Vue ≥ 3.2。规范组件名只有 `<MachTable>`；适配包自动依赖 Core，并重导出公共类型和能力。

```bash
pnpm add @agile-team/mach-table-vue
```

```ts
// main.ts：只引入一次
import "@agile-team/mach-table-vue/styles.css";
```

## 三种接入模式

### 局部导入

只有少量路由使用表格时，在页面正常 import。若路由本身懒加载，表格自然进入路由 chunk。

```vue
<script setup lang="ts">
import { h } from "vue";
import {
  MachTable,
  defineVueColumns
} from "@agile-team/mach-table-vue";

interface Order { id: string; product: string; amount: number; status: "paid" | "pending" }
const rows: Order[] = [{ id: "SO-001", product: "卷材", amount: 12800, status: "pending" }];
const columns = defineVueColumns<Order>([
  { field: "product", headerName: "产品", flex: 1, editable: true },
  { field: "amount", headerName: "金额", width: 140, filter: "number" },
  {
    field: "status",
    headerName: "状态",
    render: (row) => h("span", { class: `order-status--${row.status}` }, row.status === "paid" ? "已支付" : "待支付")
  }
]);
</script>

<template>
  <div style="height: 600px">
    <MachTable
      :column-defs="columns"
      :row-data="rows"
      row-key="id"
    />
  </div>
</template>
```

`render(row, index, params)` 是 Vue 业务列的推荐自定义方式：列、字典映射和展示规则保持在同一份数据配置中，并且可以直接返回 `h()` 创建的任意 Vue VNode。富内容会遵循内置默认值、应用配置、当前表格和单列的 `align` / `headerAlign` 覆盖链。`#cell-*`、`#header-*` 和 `#editor-*` 插槽继续保留，适合必须贴近页面模板的复杂交互；同列同时声明时，具名插槽优先。

### 同步全局插件

大多数页面都使用表格时，在入口注册一次，任意模板直接使用 `<MachTable>`。

```ts
import { createApp } from "vue";
import { MachTablePlugin } from "@agile-team/mach-table-vue";

createApp(App).use(MachTablePlugin).mount("#app");
```

### 异步全局插件

中后台平台希望保持首屏轻量时，注册异步边界，组件与 Core 在第一次渲染表格时加载。

```ts
import AsyncMachTablePlugin, { preloadMachTable } from "@agile-team/mach-table-vue/async";

app.use(AsyncMachTablePlugin, {
  asyncComponentOptions: {
    loadingComponent: GridLoading,
    errorComponent: GridLoadError,
    delay: 120,
    timeout: 15_000,
    onError(error, retry, fail, attempts) {
      if (attempts <= 2) retry();
      else fail();
    }
  }
});

// 可选：在路由 hover 时预取；重复调用安全。
void preloadMachTable();
```

样式仍应同步引入，避免异步组件首次出现无样式闪烁。

## 按需统一项目差异

通常不需要配置文件。项目确有统一差异时，再定义一次：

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

将这个文件导入应用入口，作为 `app.use(MachTablePlugin, machTableConfig)` 的第二个参数；基础接入不需要它。

路由或布局可以响应式叠加：

```ts
provideMachTableConfig(() => ({
  defaults: { theme: dark.value ? "dark" : "light" }
}));
```

优先级为应用配置 → 路由/布局配置 → 命名预设 → 当前表格 props。详见[配置中心](/guide/configuration)。

## 同页选择不同场景

```vue
<MachTable :column-defs="orderColumns" :row-data="orders" row-key="id" />
<MachTable preset="detail" :column-defs="materialColumns" :row-data="basketA" row-key="id" />
<MachTable preset="detail" :column-defs="materialColumns" :row-data="basketB" row-key="id" />
```

默认 `list` 保留序号、分页与表头工具；`detail` 保留序号、默认纯文字表头和只读、不分页，表体高度最多 330px，超过后虚拟滚动。主题、密度、斑马纹与宽度布局独立于场景；数据增减不会自动切换。已有同名自定义 preset 完整优先，要继承内置再修改时使用 `createMachTablePreset("detail", overrides)`。

单表 props 或单列 `editable: true` 可覆盖业务差异，只读不替代权限校验。全局 `defaultPreset: false` 或单表 `:preset="false"` 可退出场景。动态切换会回退场景字段，不主动清空排序、筛选或选择；改变列配置仍遵循已有编辑器重建规则，先保存或放弃未提交草稿。

## Props、事件和暴露实例

- 所有 `GridOptions` 都可作为 props；模板使用 kebab-case。
- `class/style/id/data-*/aria-*` 透传宿主；`grid-class-name` 作用于内部 grid 根元素。
- Core 事件以 Vue kebab-case 监听，如 `@selection-changed`。
- 组件暴露 `getApi()`、`getResolvedConfig()` 与 `explainOption()`。

业务确有较多实例属性时，把稳定行为放进页面的 `data.ts` 或共享配置模块，使用 Vue 原生对象绑定；高频数据仍保持显式：

```vue
<MachTable
  v-bind="tableConfig"
  :ref="table.ref"
  :column-defs="columns"
  :row-data="rows"
/>
```

`defineVueTableConfig()` 可以从已声明类型的 `rowData` 推断整行，`render` 中可直接访问业务字段。

```ts
import { defineVueTableConfig } from "@agile-team/mach-table-vue";

type Order = { id: string; customer: string };
const rows: Order[] = [{ id: "SO-001", customer: "星海科技" }];
const tableConfig = defineVueTableConfig({
  rowData: rows,
  rowKey: "id",
  columnDefs: [{ field: "customer", headerName: "客户", render: row => row.customer }]
});
```

响应式数据可继续显式绑定。只包含布局的共享对象用 `satisfies MachTableVueProps` 保留实际属性，组合到有行数据的配置时仍能推断行类型。列定义独立于数据时，可用 `defineVueColumns<Row>()` 为回调提供类型。动态报表的列定义由接口字段生成，同一字段方案下复用列数组。

已知字段可用已有的 `createColumnHelper<Row>()`。`accessor()` 会检查字段路径并推断单元格值，也可直接写 Vue `render`。

```ts
import { createColumnHelper } from "@agile-team/mach-table-vue";

type Order = { id: string; amount: number };
const { accessor } = createColumnHelper<Order>();
const columns = [accessor("amount", {
  headerName: "金额",
  valueFormatter: ({ value }) => value.toFixed(2)
})];
```

```vue
<MachTable
  :ref="table.ref"
  :column-defs="columns"
  :row-data="rows"
  row-key="id"
  row-selection="multiple"
  :persistence="{ key: 'tenant:user:orders' }"
  @selection-changed="onSelectionChanged"
  @grid-error="reportGridError"
/>
```

## `useMachTable()`

```ts
const table = useMachTable<Order>();

function exportCsv() {
  const csv = table.api.value?.io.exportCsv({ prependBOM: true });
}

function undo() {
  table.api.value?.editing.undo();
}
```

返回：

- `ref`：绑定 `<MachTable :ref="table.ref">`。
- `api`：挂载后的响应式领域 API，卸载后自动置空。
- `ready`：首个布局帧和 `gridReady` 完成后为 `true`。

工具栏需要实时读取本地勾选结果时，传入 `useMachTable<Order>({ selection: true })`，即可获得只读的 `selectedRows`。如果只在按钮点击时取值，直接调用 `table.api.value?.selection.getRows()`。详见[响应式勾选结果](/recipes/selection#vue-响应式勾选结果)。

## 原生 slots

列通过 `colId`（未配置时为 `field`）匹配 `#cell-*`、`#header-*` 与 `#editor-*`。还支持通用 `#cell/#header/#editor`、`#loading/#empty/#error/#detail/#actions`。

加载态和空态已有可直接投产的默认呈现；只有需要品牌化时才声明 `#loading` / `#empty`，一旦声明，slot 始终拥有最高优先级。

```vue
<MachTable :column-defs="columns" :row-data="rows" :loading="loading">
  <template #header-status>订单状态</template>
  <template #cell-status="{ value }">
    <ElTag :type="value === 'done' ? 'success' : 'warning'">{{ value }}</ElTag>
  </template>
  <template #editor-amount="{ value, setValue, commit, cancel }">
    <ElInputNumber
      :model-value="value"
      @update:model-value="setValue"
      @keyup.enter="commit"
      @keyup.esc="cancel"
    />
  </template>
  <template #loading><AppTableSkeleton /></template>
  <template #empty><AppEmpty description="暂无订单" /></template>
</MachTable>
```

slot 自动继承宿主 appContext，并在虚拟行复用、覆盖层替换和表格销毁时卸载。

## 可选工作流与 UI

```ts
import {
  useMachTableQuery,
  useMachTableEditing,
  useMachTableController
} from "@agile-team/mach-table-vue/workflows";
import { MachTableToolbar } from "@agile-team/mach-table-vue/ui";
```

`useMachTableQuery` 管理请求取消、过期响应、分页、加载/空/错状态与跨页选择；`useMachTableEditing` 管理脏数据、部分成功和冲突；`useMachTableController` 将表格、查询、编辑、选择和工具栏命令组合为单个页面控制器。

页面存在稳定配置和少量响应式状态时，直接交给 controller 组合：

```ts
const controller = useMachTableController({
  config: tableConfig,
  loading,
  theme: () => dark.value ? "dark" : "light",
  editMode,
  onGridError: reportGridError,
});
```

模板只需 `v-bind="controller.bindings.value"`。`loading`、`theme`、`editMode` 支持普通值、ref/computed 和 getter；`config` 仍是标准 Vue 表格 props，不引入第二套配置协议。

工具栏需要全局注册时：

```ts
import MachTableUiPlugin from "@agile-team/mach-table-vue/ui";
app.use(MachTableUiPlugin);
```

只有导入 `/ui` 后 TypeScript 才会声明全局 `<MachTableToolbar>`，与实际插件注册边界一致；主插件只注册 `<MachTable>`。

## 自定义 renderer 和 editor

框架桥接函数从 `/adapters` 按需导入：

```ts
import { vueCellRenderer, vueDetailRenderer } from "@agile-team/mach-table-vue/adapters";
import StatusBadge from "./StatusBadge.vue";

const columns = [{ field: "status", cellRenderer: vueCellRenderer(StatusBadge) }];
```

通用 Vue 编辑器与 Element Plus 工厂从 `/editors` 导入：

```ts
import { vueCellEditor, createElementPlusEditors } from "@agile-team/mach-table-vue/editors";
```

纯文本格式化优先使用 `valueFormatter`，避免为每个可见单元格创建组件实例。

## 响应式更新

适配器只对实际变化的配置调用一次 `api.updateOptions()`。`rowData`、`columnDefs`、主题、密度、覆盖层和事件回调均可响应式更新；卸载时自动取消请求、监听器和渲染器。
