# 树表懒加载

0.13 支持按节点异步加载子级，适合组织树、物料分类、区域资产和大目录。加载器只有在用户第一次展开可展开节点时才执行；同节点并发请求自动合并。

```ts
const options: GridOptions<Department> = {
  treeData: true,
  childrenKey: "children",
  rowData: roots,
  rowKey: "id",
  isTreeRowExpandable: ({ data }) => data.hasChildren,
  loadTreeChildren: async ({ data, signal }) => {
    const response = await departmentApi.children(data.id, { signal });
    return response.records;
  }
};
```

`rowKey` 在懒加载场景是强制性的业务约定。父子节点必须具有全表唯一、稳定的 ID；重复 ID 会进入 `gridError`，不会静默覆盖已有节点。

树输入最多支持 256 层，循环对象引用会被拒绝。完整替换、动态配置、事务新增和懒加载使用同一校验边界；候选无效时保留已有数据、未保存标记、选择与编辑状态。修正数据后可直接重试。

## 状态与重试

展开时节点会暴露只读状态：

```ts
node.treeLoading;
node.treeChildrenLoaded;
node.treeLoadError;

await api.hierarchy.loadTreeChildren(rowId);       // 已加载时直接命中缓存
await api.hierarchy.loadTreeChildren(rowId, { force: true }); // 强制重新请求并原子替换子树
api.hierarchy.isTreeRowLoading(rowId);
```

失败后展开图标进入错误态，再次点击会重试。也可以在页面错误提示中调用 `api.hierarchy.loadTreeChildren(id, { force: true })`。成功和失败分别发出：

```ts
onTreeChildrenLoaded: ({ rowId, children }) => audit.success(rowId, children.length),
onTreeChildrenLoadFailed: ({ rowId, error }) => telemetry.capture(error, { rowId })
```

## 生命周期保证

- 强制重试、删除父节点、`api.rows.setData()` 和 `api.destroy()` 会中止旧子级请求；旧调用的 Promise 及时返回 `[]`，无需等待加载器完成。
- 加载器应把 `signal` 传给请求库以停止底层工作。旧请求的迟到结果和异常不会写入新子树，也不会发出过期的失败通知。
- 同一节点的并发加载共享 Promise，避免双击造成重复请求。
- 强制重试在新数据成功后才替换旧子树；失败不会写入半棵树。
- 子树替换后重新建立索引和选择状态，展开、筛选、虚拟滚动继续使用稳定 ID。
- 多选开启 `autoCheckedChildren` 时，已勾选的未加载父节点在子项首次加载成功后会勾选可选子项，随后按新的选中集合发出 `selectionChanged`。等待期间取消勾选会取消级联，强制刷新已加载子树则按稳定 ID 保留原有选择。
- 服务端仍必须校验数据权限；前端的 `isTreeRowExpandable` 只负责交互，不是安全边界。
