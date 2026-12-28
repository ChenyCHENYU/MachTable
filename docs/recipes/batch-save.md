# 批量保存、失败与版本冲突

`api.editing.save()` 以稳定变更快照为边界：提交开始后用户可以继续编辑；旧请求成功时只确认快照中的同值修改，新产生的修改仍保持脏状态。

完整替换行数据或重新加载远程查询会创建新的数据作用域。旧请求仍向调用方返回其保存结果，但不会确认新作用域的修改，即使两个作用域包含相同的行 ID。Vue/React 编辑工作流也会隔离重挂载前的请求结果、冲突与回调。

```ts
const result = await api.editing.save(async (changes) => {
  const response = await orderApi.saveBatch(changes);
  return {
    savedRowIds: response.savedIds,
    failures: response.failures,
    conflicts: response.conflicts
  };
});

console.table(result.saved);
console.table(result.failures);
console.table(result.conflicts);
```

返回结构：

```ts
interface GridBatchSaveResult<T> {
  submitted: GridChange<T>[];
  saved: GridChange<T>[];
  failures: SaveChangeIssue[];
  conflicts: SaveChangeConflict<T>[];
}
```

handler 不返回结果时表示全部提交成功；返回 `savedRowIds` 可表达部分成功。失败/冲突行仍保持脏状态。

增量事务按行隔离回执。保存期间，如果 `rows.transact` 替换了一行，旧回执不会影响这行的新数据或编辑。同一批中未被替换的行仍可正常确认。回滚后，相应行的旧撤销记录同步失效。

## 校验失败

```ts
return {
  savedRowIds: ["order-1"],
  failures: [{
    rowId: "order-2",
    code: "AMOUNT_REQUIRED",
    message: "金额不能为空",
    colIds: ["amount"],
    retryable: false
  }]
};
```

## 乐观锁冲突

```ts
return {
  conflicts: [{
    rowId: "order-3",
    code: "VERSION_CONFLICT",
    message: "订单已被其他用户修改",
    serverData: latestOrder,
    serverVersion: latestOrder.version,
    retryable: true
  }]
};
```

业务必须明确选择：

```ts
resolveSaveConflict(api, conflict, "acceptServer");
resolveSaveConflict(api, conflict, "keepLocal");
```

Vue/React 的 `useMachTableEditing()` 提供响应式封装：

```ts
const editing = useMachTableEditing(table, { guardBeforeUnload: true });
const result = await editing.saveDetailed(orderApi.saveChanges);

if (result.conflicts.length) {
  editing.reveal(result.conflicts[0].rowId);
  editing.resolveConflict(result.conflicts[0].rowId, "keepLocal");
}
```

`saveDetailed()` 与 Core `editing.save()` 返回相同明细；便利 `save()` 仅返回成功的 `GridChange[]`。同一实例不允许并发保存，重复调用会立即报错，避免响应顺序不确定。
