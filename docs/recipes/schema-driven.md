# Schema 驱动渲染

报表接口可以一起返回列和行。列定义已经是 `{ field, headerName }` 时，直接传给 `columnDefs`。接口使用 `field / title / type` 描述字段时，用 `buildColDefsFromSchema()` 转换。

## Vue 接入报表接口

假设项目的 `getReportApi()` 返回 `{ schema: GridSchema, rows: ReportRow[] }`，每行含有稳定、唯一的 `id`。

```vue
<script setup lang="ts">
import { computed, onMounted, shallowRef } from "vue";
import { MachTable, buildColDefsFromSchema } from "@agile-team/mach-table-vue";
import { getReportApi } from "@/api/report";

const report = shallowRef<Awaited<ReturnType<typeof getReportApi>>>();
const schema = computed(() => report.value?.schema);
const columns = computed(() => schema.value ? buildColDefsFromSchema(schema.value) : []);
const rows = computed(() => report.value?.rows ?? []);

async function loadReport() {
  report.value = await getReportApi();
}

onMounted(loadReport);
</script>

<template>
  <MachTable :column-defs="columns" :row-data="rows" row-key="id" />
</template>
```

一次替换响应即可更新列和行。只刷新数据或翻页时，复用同一份 `schema`，避免重新生成列定义。跨查询保持字段标识稳定，表头名称可以随接口更新。

同一个报表新增或删减字段时，表格按稳定列 ID 延续现有列偏好。切换到独立报表时，Vue 用 `:key="reportId"` 区分实例。启用列状态持久化的页面也应为每个报表分配独立的 `persistence.key`。

`initialSort` 在列首次创建时生效。刷新同 ID 列的标题或配置，会保留用户当前排序，包括已经清空排序的状态。

## 带分页、取消和重试的动态报表

远程列表复用 `useMachTableQuery`。项目接口层验证响应、转换字段，并返回 `{ rows, total, columns }`；`columns` 是项目自己的扩展元数据，表格包不识别后端协议。

```ts
import { shallowRef } from "vue";
import type { ColDef } from "@agile-team/mach-table-vue";
import { useMachTableQuery } from "@agile-team/mach-table-vue/workflows";
import { getReportPageApi, type ReportRow } from "@/api/report";

const columns = shallowRef<ColDef<ReportRow>[]>([]);
const { bindings } = useMachTableQuery({
  query,
  rowKey: "id",
  request: getReportPageApi,
  onSuccess: ({ columns: nextColumns }) => { columns.value = nextColumns; }
});
// <MachTable v-bind="bindings" :column-defs="columns" />
```

`onSuccess` 从 `getReportPageApi` 的返回值推断完整类型。项目在 `request` 返回前校验列元数据，只在 `onSuccess` 中同步应用已接收的列。Vue 会将列和行一起交给表格，包含列变化但返回零行的情况。旧请求晚到、取消及末页补查的中间结果都不会改变表头。

字典晚到时由项目订阅字典并调用 `api.view.refreshCells()`，普通 `valueFormatter` 重新读取标签即可。更新下拉选项时，由项目更新编辑器的 `cellEditorParams.options` 或集合筛选器的 `filterParams.values`。替换编辑器配置前先提交或放弃已有草稿。

## Schema 结构

```ts
import { buildColDefsFromSchema, createGrid } from "@agile-team/mach-table";
import type { GridSchema } from "@agile-team/mach-table";

const schema: GridSchema = {
  fields: [
    { field: "orderNo", title: "订单号", type: "string", width: 130 },
    { field: "owner",   title: "负责人", type: "select", width: 110, editable: true,
      options: [{ label: "张三", value: "zhang" }, { label: "李四", value: "li" }] },
    { field: "amount",  title: "金额", type: "number" },
    { field: "done",    title: "完成", type: "boolean", width: 70 },
    { field: "at",      title: "更新时间", type: "date", format: "datetime", width: 150 },
    { field: "remark",  title: "备注", filterable: false, hidden: false }
  ],
  groups: [{ groupId: "execution", title: "执行信息", fields: ["owner", "amount"] }]
};

const api = createGrid(host, {
  columnDefs: buildColDefsFromSchema(schema),
  rowData
});
```

## 字段类型自动映射

启用字段筛选时，按下面的类型推导筛选器。表格默认配置也可以选择一个明确的筛选器。

| `type` | 生成行为 |
| --- | --- |
| `"string"`（默认） | 文本过滤器 |
| `"number"` | 居中等宽数字、数字过滤器；`editable` 时使用数字编辑器，即使初始值为空 |
| `"date"` | `format: "date" \| "datetime"` 格式化、日期过滤器；`editable` 时使用日期编辑器，即使初始值为空 |
| `"select"` | options 字典翻译显示（`value → label`）+ set 过滤器；`editable` 时生成 select 下拉编辑器（值为原始 value） |
| `"boolean"` | `是 / 否` 格式化 + set 过滤器 |

## 字段清单

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `field` | `string` | 数据字段（必填） |
| `title` | `string` | 表头文本 |
| `type` | `string \| number \| date \| select \| boolean` | 字段类型 |
| `width` / `minWidth` / `maxWidth` / `flex` | `number` | 列宽 |
| `pinned` | `"left" \| "right"` | 固定列 |
| `sortable` / `resizable` | `boolean` | 省略时沿用表格的列默认值 |
| `filterable` | `boolean` | `false` 关闭筛选，`true` 使用字段类型对应的筛选器，省略时沿用列的筛选策略 |
| `editable` / `hidden` | `boolean` | 显式开启编辑或隐藏字段，默认可见且只读 |
| `options` | `{ label, value }[]` | select 字典 |
| `format` | `"date" \| "datetime"` | date 展示格式 |
| `cellClass` | `string \| string[]` | 附加类名 |

列默认值来自应用配置、场景和单表 `defaultColDef`。当字段省略 `filterable` 时，默认 `filter: false` 会关闭筛选，`filter: true` 按字段类型推导，`filter: "text"` 等具体配置则选定对应的筛选器。`list` 因此保留按类型筛选，`detail` 保留纯文字表头。直接调用 `createGrid()` 且未设置筛选策略时，Schema 列仍沿用按类型筛选的默认行为。交互式调宽还需要表格级的 `enableColumnResize`。

## groups 与字段去重

`groups[].fields` 引用的字段渲染为分组表头子列。未分组字段按声明顺序排在前，同名字段只出现一次。分组会改名或有同名分组时，为每组提供唯一、稳定的 `groupId`，更新标题时便可保留组内列顺序。

## 与渲染器注册表组合（完全可序列化配置）

Schema 覆盖通用映射；特殊列用**注册名**表达，整份列配置可存 JSON：

```ts
import { buildColDefsFromSchema, isColDefGroup } from "@agile-team/mach-table";

// 专用配置文件集中维护代码侧能力
const components = {
  cellRenderers: { statusBadge: (p) => renderStatusBadge(p.value) },
  cellEditors: { "ep-select": epSelectEditor() }
};

// 根据稳定字段名追加注册的 renderer
const defs = buildColDefsFromSchema(schema).map(column =>
  !isColDefGroup(column) && column.field === "status"
    ? { ...column, cellRenderer: "statusBadge" }
    : column
);
```

把 `components` 放进 `defineMachTableConfig({ components })` 可供全应用复用；也可以只传给当前表格。Schema 只保存稳定注册名，不保存函数。
