# 固定首末行（Pinned Rows）

表体上方和下方都可配置多条**只读展示行**。它们保持纵向位置并跟随正文横向滚动，常用于汇总、差异展示和快捷操作。

## 使用

```ts
createGrid(host, {
  columnDefs,
  rowData,
  pinnedTopRowData: [
    { name: "差异行", amount: -120, updatedAt: "2026-08-26" }   // 结构与 rowData 相同
  ],
  pinnedBottomRowData: [
    { name: "合计", amount: 99800, updatedAt: "" }
  ]
});
```

固定行数据结构必须与 `rowData` 一致（走同一套 ColDef 渲染）。

## 运行时更新

```ts
api.view.setPinnedRows("top", [diffRow]); // 传 null/[] 清空并隐藏该区域
api.view.getPinnedRows("top");
api.view.setPinnedRows("bottom", [totalRow]);
api.view.getPinnedRows("bottom");
```

## 渲染能力

固定行支持与普通行一致的**展示类**能力：

| 能力 | 支持 |
| --- | --- |
| `valueFormatter` / `cellRenderer` / `cellClass` / `cellStyle` / `tooltipValueGetter` | ✅ |
| 多级表头对齐、固定列对齐、横向滚动同步 | ✅ |
| `wrapText`（配合足够行高） | ✅ |
| 复选框列 / 展开列 / 拖拽列 / 序号列 | 渲染为空占位 |

宽表的固定行与正文共用中心列窗口。横滚时仍在窗口内的控件保留 DOM 和焦点，离开窗口的渲染器会释放。

## 语义边界（设计为只读）

- 不参与选择、编辑、排序、过滤、分组
- 不计入 `api.rows.getCount()` 与序号列
- CSV 导出不包含固定行
- 行高跟随 `rowHeight`（暂不支持 `getRowHeight` 单独定制固定行）

## 与合计行（showSummary）的区别

| 方案 | 适用 |
| --- | --- |
| `pinnedTop/BottomRowData` | 需要**完整数据行**的展示（如"本页合计 + 上期对比"两行、带渲染器的差异行） |
| `showSummary + summaryMethod` | 每列一段文本的简单合计（跟随过滤/排序自动重算） |
| 状态栏 `rangeAggregate` | 用户框选的临时聚合 |

三者可同时使用。

宽表合计仍为参与合计的所有列生成结果，横滚只更新窗口中的合计单元格。回调同步替换列或销毁表格时，旧计算随即结束，当前视图使用最新一轮结果。

## 常见示例：跟随数据变化的合计

```ts
onCellValueChanged: () => {
  const sum = rows.reduce((a, r) => a + r.amount, 0);
  api.view.setPinnedRows("bottom", [{ name: "合计", amount: sum }]);
}
```
