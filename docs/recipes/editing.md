# 单元格与整行编辑

## 进入编辑的方式

| 方式 | 配置 |
| --- | --- |
| 双击 | 默认（列 `editable: true`） |
| Enter / F2 | 焦点格可编辑时 |
| 单击 | `singleClickEdit: true`（全局）或列级 `singleClickEdit: true` |
| 编程式 | `api.editing.startCell({ rowIndex: 0, colId: "name" })` |

结束：就地对勾、Enter 或 Tab（保存）；就地取消按钮或 Escape（取消）；命令式流程使用 `await api.editing.stop({ cancel })`。鼠标移动、重新定位光标和普通焦点移出不会隐式结束当前事务。点击另一个可编辑单元格会先校验并提交当前值，再直接切换到目标编辑器；校验失败时仍停留在原单元格。

整单保存、切换记录或导出前可调用 `await api.editing.commit()`。空闲时直接返回 `true`，有活动编辑时沿用同一套校验与提交。校验失败、网格销毁或该操作被新的编辑意图替代时返回 `false`，调用方可以停在当前流程。`stop({ cancel: true })` 继续用于主动放弃草稿。

可编辑格默认在 hover / 键盘聚焦时显示轻量铅笔入口。进入编辑后，输入框独占单元格内容宽度，对勾/取消作为当前格旁的小工具条展示，不挤压输入值。工具条在表内自动避让边界，随滚动定位，编辑结束即回收；对勾与 Enter 走同一条校验提交链路，取消与 Escape 都不会写值：

```ts
const options = {
  editableIndicator: "hover" // "always" | "none"
};
```

`hover` 保持浏览态干净，`always` 适合录入型页面，`none` 适合完全依赖双击、键盘或外部按钮的场景。

超宽列与合并格保留逻辑宽度，编辑输入只占当前分区的可见范围；横向滚动、调宽不会挤走输入值或重建当前编辑器。复合编辑器沿用原有定位上下文，无需添加特殊配置。

单元格完全离开虚拟视区或被新跨度覆盖时，按普通虚拟单元格统一释放：同步有效值提交，无效值或尚未结束的异步校验取消，旧校验结果不会晚到写入。整行编辑则只暂存草稿，返回视区时重建编辑器并恢复草稿。

校验只属于发起提交的编辑会话。校验回调同步取消原编辑并开启新会话时，原提交返回 `false`，新会话可独立校验和提交。

## 整行编辑

整行编辑不是连续触发多个单元格提交。它会暂存该行所有可编辑值，全部校验通过后再事务式写入，并把这一批改动作为一个 undo 批次；任意字段校验失败或 `valueSetter` 拒绝时，已尝试的字段会回滚，不发送部分 `cellValueChanged`，整行继续保持编辑。

```ts
import { rowActionsColumn } from "@agile-team/mach-table";

const options = {
  editType: "fullRow",
  columnDefs: [
    { field: "name", editable: true },
    { field: "age", editable: true, cellEditor: "number" },
    { field: "department", editable: true, cellEditor: "select",
      cellEditorParams: { options: [
        { label: "技术部", value: "tech" },
        { label: "人事部", value: "hr" }
      ] } },
    rowActionsColumn({
      onView: ({ data }) => openDetail(data),
      onDelete: ({ data }) => confirmDelete(data),
      labels: { view: "查看", edit: "编辑", delete: "删除", save: "保存", cancel: "取消" }
    })
  ]
};
```

浏览态操作列显示查看、编辑、删除等业务动作；点击编辑后，整行可编辑格切为输入框，操作列只保留对勾和取消。此时 Enter 提交整行、Escape 取消整行、Tab / Shift+Tab 在该行编辑器间循环。

也可完全由业务按钮控制：

```ts
api.editing.startRow(rowIndex);
api.editing.isRowActive(rowIndex);
await api.editing.stop();                 // 校验并保存草稿到行数据
await api.editing.stop({ cancel: true }); // 丢弃整行草稿
```

同一表格同一时刻只允许一个编辑会话，避免多行草稿、排序过滤和虚拟滚动之间出现隐式冲突。横向或纵向虚拟滚动会保存整行草稿并在单元格重新出现时恢复编辑器。

跨字段规则使用 `rowEditValidator`。`values` 以 `colId` 为键包含全部可编辑草稿；返回普通字符串会定位到首个变更格，返回 `{ [colId]: message }` 可同时精确标红多个字段：

```ts
rowEditValidator: async ({ values, data }) => {
  if (new Date(String(values.startAt)) > new Date(String(values.endAt))) {
    return { startAt: "开始时间不能晚于结束时间", endAt: "请调整时间范围" };
  }
  return await permissionApi.canEdit(data.id) ? true : "当前记录已被锁定";
}
```

## 内置编辑器

| `cellEditor` | 推断规则 | 值类型 |
| --- | --- | --- |
| `"text"`（默认） | — | `string` |
| `"number"` | 原值是 number | `number \| null` |
| `"date"` | 原值是 Date / ISO 字符串 | `string`（保留原值时间部分 `HH:mm`） |
| `"select"` | 配了 `cellEditorParams.options` 或 `values` | 选项原始类型 |

```ts
{ field: "level", editable: true, cellEditor: "select",
  cellEditorParams: { values: ["P1", "P2", "P3"] } }
```

展示文案与存储值不同时使用 `options`；界面显示 `label`，提交时保持 `value` 的原始字符串或数字类型：

```ts
{ field: "status", editable: true, cellEditor: "select",
  cellEditorParams: { options: [
    { label: "待处理", value: "pending" },
    { label: "已完成", value: "completed" }
  ] } }
```

编辑器按值类型自动推断，多数情况只需 `editable: true`。

有效 `Date` 按 `toISOString()` 初始化日期，与 schema 日期列保持一致；取消不替换原对象，提交仍使用上表的字符串契约。无效 `Date` 通过 `onGridError` 报告且不打开空输入框。需要时区、秒或毫秒精度时，使用业务日期编辑器和列值策略，不依赖原生 `date` 输入保留这些信息。

## 动态可编辑

```ts
{ field: "qty", editable: (p) => p.data.status === "draft" }
```

粘贴 / 填充柄 / Delete 批量清除同样遵守此规则（只写可编辑格）。

## 写值链路：valueSetter

默认按 `field` 点路径写值。自定义：

```ts
{
  field: "price",
  editable: true,
  valueSetter: (p) => {
    if (p.newValue < 0) return false;          // 返回 false = 未变更（不发事件）
    p.data.price = p.newValue;
    return true;
  }
}
```

`valueSetter` 只写当前字段，派生金额用 `valueGetter` 计算。不要在 setter 中修改其他字段或发起请求，这些副作用无法作为当前单元格的值参与撤销。需要一起提交的复合值（如检测结果与取样时间），将它们保存为同一个不可变对象，编辑器返回新对象，校验、粘贴和撤销便可共用同一条链路。

Delete / 剪切清空沿用 `null` 候选值，经过 `validate` 和 setter，不重复调用 `valueParser`。复合列若以空对象表达“未填写”，在这两处明确接受并规范化 `null`；setter 仍只修改本列负责的值。

内置 select 编辑器、筛选条件、分页容量、列工作台固定位置和官方工具栏密度共用同一套主题化下拉：不触发操作系统原生弹层，支持方向键、Home / End、Enter、Escape 和 Tab，并保留隐藏原生 `select` 的 `change` 兼容契约。

编辑 / 粘贴 / 填充 / 剪切 / 撤销全部走同一写值链路。

## 校验（validate）

```ts
{
  field: "score",
  editable: true,
  validate: (value) =>
    typeof value === "number" && value >= 0 && value <= 100 ? true : "请输入 0-100"
}
```

- 返回字符串 = 拦截：编辑器红框 + title 提示、保持编辑态、**值不落库**、不发 `cellValueChanged`
- 修正后重新输入即清除错误态
- `null` / `undefined` / `true` 均视为通过

校验也可返回 Promise，适合唯一性、库存、权限等服务端规则：

```ts
{
  field: "code",
  editable: true,
  validate: async (value) => {
    const available = await businessApi.checkCode(value);
    return available ? true : "编码已存在";
  }
}
```

异步校验期间编辑器进入 `aria-busy` 且禁止重复提交；校验失败恢复焦点，取消编辑或组件卸载会让迟到结果失效。命令式流程使用 `await gridApi.editing.stop()`。

## 自定义编辑器

`getValue()` 抛错时，`await api.editing.commit()` 返回 `false`。整行编辑会先读取所有字段，读取失败时不写入其他字段。保留输入并提示用户修正后再提交。切换其他列的显示或固定状态时，仍在可见范围内的编辑单元格保留草稿。

实现 `ICellEditor` 接口即可，返回 `{ el, getValue, focus?, destroy? }`：

```ts
cellEditor: (params) => {
  const input = document.createElement("input");
  input.className = "mach-editor-input";
  input.type = "text";
  input.value = params.value ?? "";
  return {
    el: input,
    getValue: () => input.value,
    focus: () => { input.focus(); input.select(); },
    destroy: () => { /* 清理（如卸载 Vue/React root）*/ }
  };
};
```

挂 UI 库组件（el-select / n-date-picker 等）见 [Element Plus 集成](/guide/element-plus) / [Naive UI 集成](/guide/naive-ui)。

每个挂载实例只清理一次。清理回调同步取消编辑、退出页面或开启下一会话时，旧会话会先解除归属，避免重复销毁或清掉新编辑器；新会话的异步校验也不会复用旧提交 Promise。自定义组件负责释放自身监听、弹层和框架 root。

高频编辑器建议集中放进组件注册表，再用字符串引用：

```ts
const tableOptions = {
  components: { cellEditors: { qtyEditor: myEditor } }
};
{ field: "qty", editable: true, cellEditor: "qtyEditor" }
```

应用级复用时把同一份 `components.cellEditors` 放到 `mach-table.config.ts`；单页特例则只传当前表格，避免隐式全局污染。

## 键盘流

单元格模式下，`Tab` / `Shift+Tab` 在可编辑格之间跳转；Enter 确认，Escape 取消。整行模式下，Tab 在当前行编辑器间循环，Enter 提交整行，Escape 取消整行。

## 事件

```ts
onCellEditingStarted: (e) => console.log("开始", e.colId),
onCellEditingStopped: (e) => console.log("结束", e.oldValue, e.newValue),
onRowEditingStarted: (e) => console.log("开始编辑行", e.rowIndex),
onRowEditingStopped: (e) => console.log("整行结束", e.cancelled, e.changes),
onCellValueChanged: (e) => {
  // 编辑/粘贴/填充/清除/撤销 统一入口
  api.columns.autoSize(e.colDef.colId ?? "");
  submitDraft(e.data);
}
```

## 与撤销联动

每次成功写值自动入撤销栈；`api.editing.undo()` 可回滚（含批量操作整体回滚），详见[撤销/重做](/recipes/undo-redo)。

## 脏数据、批量保存与回滚

成功写值同时进入变更跟踪，无需业务层另建一份 diff：

```ts
api.editing.getDirtyRowIds();
api.editing.getChanges();

try {
  await api.editing.save((changes) => orderApi.saveBatch(changes));
} catch (error) {
  // 保存失败不会清理 dirty 集合，可重试或让用户回滚。
}

api.editing.rollback([rowId]);
```

`api.editing.save()` 先固定本次快照。若网络请求期间用户把同一格继续从 B 改为 C，服务端确认 B 后，本地仍保留 `B → C` 的待保存变更，不会把新编辑错误地标成已保存。完整失败/冲突协议见[批量保存、失败与版本冲突](/recipes/batch-save)。

Vue 页面推荐直接使用响应式控制器：

```ts
import { useMachTable } from "@agile-team/mach-table-vue";
import { useMachTableEditing } from "@agile-team/mach-table-vue/workflows";

const grid = useMachTable<Order>();
const edit = useMachTableEditing(grid, {
  guardBeforeUnload: true,
  onSaveError: (error) => message.error(toErrorMessage(error))
});

async function save() {
  const result = await edit.saveDetailed(async (changes) => {
    const result = await orderApi.saveBatch(changes);
    // 部分成功时只确认成功行，失败行继续保持 dirty 供修正/重试。
    return { savedRowIds: result.successIds };
  });
  if (result.conflicts.length) edit.reveal(result.conflicts[0].rowId);
}
```

模板可直接绑定 `edit.dirty`、`edit.saving`、`edit.saveError`、`edit.changes`、`edit.saveIssues` 和 `edit.failedRowIds`；使用 `edit.rollback(rowIds)` 回滚，使用 `edit.reveal(rowId, colId, true)` 定位并打开失败单元格，使用 `edit.resolveConflict()` 显式接受服务端值或保留本地值。重复点击保存会被拦截，卸载时监听器自动清理。

`reveal()` 按稳定行 ID 定位。默认将目标行滚到视口中间，也可以使用 `edit.reveal(rowId, { position: 'nearest' })` 仅在目标行超出视口时滚动。客户端分页会先切到目标行所在页，再滚动和编辑。需要在切页后使用不同的对齐方式时，可设置 `positionOnPageChange`。对象参数也支持 `colId` 和 `edit`。筛选隐藏、树节点未展开或尚未加载的行返回 `false`，不会清除筛选或自动请求远端页面。服务端分页仅定位当前已加载页。导航回调若同步替换数据、切换表格或改变页面，身份检查未通过也返回 `false`，避免打开其他记录的编辑器。
