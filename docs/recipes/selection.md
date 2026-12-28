# 行选择

切换主从表的数据范围时，可调用 `api.view.resetInteraction()` 清除勾选和单元格选区，并回到首行、首页。列宽、列顺序、筛选和排序继续保留。

## 基础：多选

```ts
createGrid(host, {
  columnDefs: [
    {
      colId: "sel", headerName: "", width: 46, pinned: "left",
      checkboxSelection: true,
      sortable: false, resizable: false, movable: false
    },
    { field: "name", headerName: "名称" }
  ],
  rowData,
  rowSelection: "multiple",        // 开启后行点击也可选中（Ctrl 加选、Shift 范围）
  rowKey: "id"
});
```

交互一览：

| 操作 | 行为 |
| --- | --- |
| 点击行 | 选中当前行并清除其他已选行 |
| 点击复选框 | 切换当前行勾选状态 |
| Ctrl(Win) / Cmd(Mac) + 点击 | 加选/减选 |
| Shift + 点击 | 从锚点行到当前行范围选 |
| 表头复选框 | 勾选或取消当前页筛选后可选的行，保留其他页和筛选隐藏的选择 |
| 空格键 | 选中焦点行 |
| Ctrl/Cmd + A | 全选 |

在随机分块数据源中，Shift 范围选择只勾选区间内已加载且允许选择的行。跨过未加载的分块不会额外请求数据。

## 点行联动详情，勾选批量操作

主从表用 `rowClicked` 切换明细，用 `selectOnRowClick: false` 保留独立的批量勾选。

```ts
createGrid(host, {
  rowData,
  rowKey: "id",
  columnDefs: [selectionColumn(), { field: "name", headerName: "名称" }],
  rowSelection: "multiple",
  selectOnRowClick: false,
  onRowClicked: ({ rowNode }) => openDetail(rowNode.data)
});
```

Vue 使用 `:select-on-row-click="false"` 和 `@row-clicked`。按住 Shift、Ctrl 或 Cmd 点击普通单元格也只触发行点击，不改变已选行。复选框、键盘选择和 `api.selection` 继续按原规则工作。单元格焦点跟随点击，页面可自行保存当前明细行。

## 单选（radio 形态）

```ts
rowSelection: "single"
```

复选框列自动渲染为 radio；点击新行自动取消旧行；再次点击已选行保持选中。

程序化选择同样遵守模式。`single` 最多保留一行，切换到单选时保留首个有效选择；`none` 禁止新增选择，仍可清空已有选择。

## 行级禁选

```ts
{
  colId: "sel", checkboxSelection: true,
  selectable: (p) => p.data.status !== "locked"   // 锁定行禁用复选框
}
```

禁选行：复选框 disabled、点击行不选中、`selectAll` / 分组级联 / 树形级联自动跳过。树表刷新或提交行事务后，组件按最新数据重新计算级联勾选，禁选父行也不会进入批量操作。

## 编程式 API

```ts
api.selection.getRows();                     // 数据数组（含被过滤隐藏的选中行）
api.selection.getNodes();                      // 行节点
api.selection.getIds();                        // id 数组（无限模式未加载行也在内）
api.selection.getVisibleRows();              // 当前展示页内的选中行

api.selection.setById("r5");                    // 选中（默认清除其他）
api.selection.setById("r6", true, false);       // 选中且不清除其他
api.selection.setRows([rowA, rowB]);          // 批量选中，替换原选择
api.selection.selectAll(true);               // 选中当前展示页的行
api.selection.selectAll(false);              // 选中已加载的行，包括筛选隐藏的行
api.selection.clear();
```

`setRows(rows)` 使用配置的 `rowKey` 匹配已加载行，因此接口重新返回的对象也可以按键回选。省略 `rowKey` 时，传入原始行对象即可。多个目标只遍历一次已加载数据；同一对象出现在多行时，匹配首次出现的行。要追加到已有选择，使用 `setRows(rows, false)`。

编程式选择遵循 `rowSelection`。`none` 禁止选中，`single` 始终只保留一行，批量传入时取第一个有资格的行。通过 `setMode("single")` 或动态配置切换为单选时，已有多选也会收敛；树级联仅在多选模式生效。

## 与过滤/排序/数据替换的交互

| 场景 | 行为 |
| --- | --- |
| 过滤隐藏选中行 | 选中保留（`api.selection.getRows()` 仍返回） |
| 排序 | 选中跟随数据行 |
| `rows.setData` 全量替换 | 有稳定 `rowKey` 时保留仍存在的选中 ID，并返回替换后的数据；无稳定键时清空 |
| `rows.setData` 或 `rows.transact({ update })` 后行变为禁选 | 从选中结果移除，数据引起的变更带有 `source: "data"` |
| `api.selection.clear()` | 清空所有页的选择和 Shift 起点 |
| `api.rows.transact({ remove })` | 选中随行删除 |
| 无限滚动翻块 / reload | 按 id 跨块保留 |

## 树形级联与分组级联

```ts
// 树形：勾选父节点自动勾选全部子孙；父复选框三态（全选/半选/空）
{ treeData: true, autoCheckedChildren: true /* 默认 */, rowSelection: "multiple" }

// 行分组：分组行复选框一键选中整组（跳过禁选行）
{ /* rowGroup 列 + multiple */ }
```

## 事件监听

```ts
onSelectionChanged: (e) => {
  console.log(e.selectedRows.length, e.selectedNodes.map((n) => n.id));
}
```

数据替换或事务改变选中结果时，事件携带 `source: "data"`。工具栏使用最新的 `selectedRows`。仅响应用户或程序主动勾选的逻辑可以跳过这类数据通知。Vue 和 React 的 `useMachTableController` 已同步提供 `selectedRows` 和 `selectedCount`，远程查询沿用其跨页选择规则。

## Vue 响应式勾选结果

本地表格要用勾选结果更新按钮、计数或合计时，在现有 `useMachTable()` 上开启订阅。设置稳定的 `row-key`，数据刷新后会保留仍存在的勾选项，并读取对应的最新记录。

```ts
import { computed } from "vue";
import { useMachTable } from "@agile-team/mach-table-vue";

const table = useMachTable<Order>({ selection: true });
const selectedCount = computed(() => table.selectedRows.value.length);
```

模板沿用 `<MachTable :ref="table.ref" row-key="id" row-selection="multiple" />`，列中使用 `selectionColumn()` 显示复选框。通过 `table.api.value?.selection` 修改勾选。默认的 `useMachTable()` 保持按需读取，服务端跨页勾选使用[查询工作流](/recipes/remote-query)。

## 常见问题

**Q：为什么 `rowSelection: "multiple"` 后没有复选框？**
复选框由 `checkboxSelection` 列声明决定；`rowSelection` 只控制选中行为。两者都配置才有复选框列。

**Q：跨页（无限模式）全选了 50 行，表头为什么是半选？**
表头全选态以服务端总行数为分母；已加载行全选时呈半选。用 `api.selection.getIds()` 获取完整选中集合。
