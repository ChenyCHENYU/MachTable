# 性能指南

## 内核已做的（你不用操心）

| 机制 | 说明 |
| --- | --- |
| 行虚拟化 | 行池复用（`index % poolSize` 槽位 + `index+nodeId` 双校验），滚动只更新变化的行；自动高度表大幅缩减时回收多余槽位 |
| 列虚拟化 | 中心区超过 20 列时，表头、正文、固定行和合计行共用列宽索引与列窗口（两列缓冲）。正文额外保留可能跨入窗口的合并锚点。合计按完整列模型计算，横滚复用已计算的结果 |
| 变高行索引 | Fenwick 树维护高度与偏移；单行变化 O(log n) 更新、O(log n) 定位，无需重建完整前缀数组 |
| 字段依赖投影 | 在资源预算内保存普通活动字段的标量基线，无关事务可跳过排序、过滤和分组；超预算、相关字段变化与不可证明依赖走完整重算 |
| 超大滚动坐标 | 普通布局超 16000000px 时压缩物理滚动轴，逻辑行高与 API 定位保持不变，不按总行数分配空白 DOM |
| 预取值排序 | Schwartzian 变换预提取排序键，避免 O(n log n) 次 valueGetter |
| 合帧与去重 | rAF 滚动合帧、className/title/style 写入前比较、`contain: layout style` |
| 范围缓存 | 框选坐标帧内缓存（8 个变更点失效），高亮零额外分配 |
| Renderer 原地刷新 | 同一行/列/renderer 优先调用 `refresh(params)`；Vue/React 更新现有组件 root，失败才安全重建 |
| 原子更新调度 | `api.batch()` 合并列/行池/布局/数据/脏单元格/固定行/合计/overlay；诊断公开请求与合并次数 |
| 合计与列宽 | 同一批数据如果触发内容测宽，只刷新一次正文与合计。拖拽预览只更新几何，分组表头复用分区内的列边界。松手后使用最终列宽计算一次合计，取消则恢复初始列宽的结果 |
| 有界性能诊断 | 最近 120 次渲染/布局/模型窗口，公开 P95、长帧、DOM 范围和可用 JS 堆指标；所有表格共享一个 Long Tasks Observer |
| 布局隔离与释放 | Root/Row 使用 `contain: layout style`，销毁时主动释放行池、几何缓存、Worker、Observer 和请求 |

## 数据侧最佳实践

### 远程大数据优先使用随机块模式

需要滚动条任意跳转时使用 `datasourceMode: "block"`，并配置 `datasourceRowCount`、稳定 `rowKey`、有界 `maxBlocksInCache`。默认最多并行 4 个块请求，显式 `api.rows.ensureLoaded()` 优先于预取，预取先沿当前滚动方向执行。快速跳转时会移除只为旧视口排队、尚未发出的任务，保留显式加载。普通“继续加载”列表保持默认 `sequential` 即可。[随机访问远程数据源](/recipes/random-access-datasource)

### 大型本地计算按证据启用 Worker

`dataProcessor` 只在超过 `dataProcessorMinRows` 且发生本地排序/过滤时启用。标准字段 Processor 不序列化函数，适合普通 `field`；复杂 valueGetter/comparator 应预计算或使用自定义 Processor。Worker 有数据复制成本，不要把它作为所有表格的默认配置。详见[Worker 数据处理](/advanced/worker-processing)。

### 1. 一定要提供稳定 rowKey

编辑/选择/撤销/行池复用全部依赖稳定 id；缺失时 `api.rows.setData()` 后行池整体重建。

### 2. 大数据量分档

| 规模 | 推荐 |
| --- | --- |
| ≤ 2 万行 | 客户端模式直接给 |
| 2 ~ 10 万行 | 客户端可用；高频过滤建议 `manualFiltering` + 服务端 |
| \> 10 万 / 未知总量 | `datasource` 无限滚动 |

### 3. valueGetter 保持纯且轻

排序/过滤/渲染都会调用它。避免在其中创建对象、做正则重活。需要派生字段时预计算进数据。

### 4. cellRenderer 返回字符串或 HTMLElement

框架组件适配器（reactCellRenderer/vueCellRenderer）每个可见单元格一个 root——仅用于富交互单元格；纯格式化用 `valueFormatter`。

### 5. 增量更新优先 `api.rows.transact()`

```ts
api.rows.transact({ update: [changedRow] });   // 局部刷新
// 而不是 rows[i] = x; api.rows.setData(rows); // 全量重建
```

实时行情、设备遥测和 WebSocket 推送应使用异步事务合批：

```ts
await Promise.all(messages.map((row) =>
  api.rows.transactAsync({ update: [row] })
));
```

默认 16ms 内的事务保持顺序执行，但过滤/排序/分组/布局管线只刷新一次。可用 `asyncTransactionWaitMillis` 调整窗口，或调用 `api.rows.flushTransactions()` 立即提交。

同一个用户动作还会修改列、数据和视图时，使用同步 `api.batch()`：

```ts
api.batch((grid) => {
  grid.rows.transact({ update: rows });
  grid.columns.setVisible("cost", canViewCost);
  grid.view.refreshCells({ rowIds, columns: ["status"] });
});
```

## 渲染侧调优

| 手段 | 说明 |
| --- | --- |
| `rowBuffer: 4` | 快速滚动场景可降到 4（默认 8）减少 DOM |
| 列数 < 20 | 列虚拟化不启用（无收益），列多时自动开启无需配置 |
| `suppressRowHoverHighlight` | 极端场景关闭 hover 三窗格同步 |
| 有界使用 autoRowSpan | 行合并需比较相邻值；最大跨度应在 rowBuffer 内，避免原锚点被虚拟窗口回收。不要用巨大缓冲替代分组布局 |
| `getRowHeight` 轻量化 | 见[变高行](/recipes/variable-height)的性能提示 |

## 测量基准

可复现基准使用固定种子 `20261026` 和固定日期，见 `examples/bench`（`pnpm --filter bench-demo dev`）：1k/10k/100k 行 × 8/30/60/100 列，含状态/进度/操作预设列，数据准备、Grid 同步构造、构造后两次 rAF 的可呈现机会分别计时，后者不等同于浏览器实际绘制或业务首屏 SLA。自动滚动报告 rAF 回调平均间隔（不伪装成 FPS）、内核渲染耗时和可见 DOM 计数。四个示例的正式构建均先通过 TypeScript / Vue SFC 检查，500 列扩展 getter 使用真实 `node.rowIndex`，避免将 NaN 列当成有效负载。

Playwright 的 Chromium 性能门禁固定验证 10 万行 × 100 列、60 帧连续纵向滚动、1 万行 × 500 列横向跳转和 30 次重复挂载/销毁：初次构建、1000 次异步更新、DOM 上限、P95 视口渲染和生命周期均有保守 CI 阈值。可单独运行：

```bash
pnpm test:performance
```

生产问题可采集不含业务行数据的快照：

```ts
api.diagnostics.resetPerformance();
// 执行需要测量的滚动或批量更新
const metrics = api.diagnostics.getPerformance();
// { sampleCount, averageRenderMs, p95RenderMs, maxRenderMs,
//   layoutSampleCount, p95LayoutMs, modelSampleCount, p95ModelMs,
//   longRenderCount, longTaskCount, longTaskTotalMs, usedHeapBytes,
//   renderedRows, renderedColumns, renderedCells }
```

`api.diagnostics.get().performance` 返回同一份指标，适合接入内部诊断面板。它是轻量观测，不替代 Chrome trace、内存 profile 或真实业务 UAT。绝对耗时受硬件、浏览器、renderer 与数据形态影响，请在目标设备用业务列模型复测，不把 README 数字当 SLA。

### 独立长稳验证

```bash
pnpm build:release
pnpm check:stability
# 30 秒短检，只验证夹具与断言。
MACH_SOAK_SECONDS=30 MACH_SOAK_SAMPLE_SECONDS=2 pnpm test:stability
# 默认 30 分钟，12 个暖机周期不计入测量时间。
pnpm test:stability
```

负载交替远程块、动态列、固定/调宽、选择、编辑、撤销/回滚、查询切换与销毁。通过 Chromium CDP 显式 GC 后记录堆、DOM、监听、弱引用销毁 root、缓存和传输计数；不把原始 `performance.memory > 0` 当作释放证明。探针只位于测试夹具，不进入发布入口。

三个暖机后样本与最后三个样本分别取堆中位数，增长预算为 8 MiB、峰值相对基线预算为 16 MiB；DOM 节点和监听器只允许少量固定波动。已销毁 root、未结束传输及内部错误分别作硬断言。结果包含实际时长、周期和每个样本，不能以短检通过替代 30 分钟记录。固定预算用于发现回归，不构成对任意自定义 renderer、真实接口或无限运行时间的无泄漏保证。

长检有独立周检/手动工作流，普通 E2E 不因此增长 30 分钟。浏览器启动遵守执行环境权限；macOS Codex seatbelt 必须在启动前通过执行工具对具体命令使用 `require_escalated`。实际执行日志与 JSON 附件才是通过证据。

## 发布体积预算

`pnpm check:size` 测量入口及其静态依赖的实际 gzip 字节，同一门槛内每个共享文件计一次，同时测量默认消费入口重新打包后的大小。`pnpm check:release-artifacts` 检查解压产物和发布包中的 sourcemap。CI 和本地 `pnpm verify` 使用相同门槛，下表由 `scripts/bundle-budgets.mjs` 生成，`pnpm check:budgets` 校验实际门槛与文档一致。

<!-- bundle-budgets:start -->
<!-- Generated from scripts/bundle-budgets.mjs; run node scripts/check-budget-docs.mjs --write. -->
| 产物 / 真实消费入口 | gzip 上限 |
| --- | ---: |
| Core ESM | 94.5625 KiB (96832 bytes) |
| Optional Worker | 8 KiB (8192 bytes) |
| Optional business policies (Core + adapters) | 2 KiB (2048 bytes) |
| Vue ESM artifacts | 11.28125 KiB (11552 bytes) |
| React ESM artifacts | 8 KiB (8192 bytes) |
| Optional XLSX bridge | 3 KiB (3072 bytes) |
| Core CSS | 8.578125 KiB (8784 bytes) |
| Optional workbench | 12 KiB (12288 bytes) |
| Optional preferences | 7 KiB (7168 bytes) |
| Optional ordering | 9 KiB (9216 bytes) |
| Optional server-side | 10 KiB (10240 bytes) |
| Optional analysis | 9 KiB (9216 bytes) |
| Optional multi-range | 4 KiB (4096 bytes) |
| Optional import planning | 4 KiB (4096 bytes) |
| Workbench CSS | 3 KiB (3072 bytes) |
| Server-side CSS | 1 KiB (1024 bytes) |
| Core createGrid consumer | 85.875 KiB (87936 bytes) |
| Vue initial adapter | 6.75 KiB (6912 bytes) |
| Vue B-side workflows | 5 KiB (5120 bytes) |
| Vue optional editors | 3 KiB (3072 bytes) |
| Vue optional UI | 3 KiB (3072 bytes) |
| React initial adapter | 6.25 KiB (6400 bytes) |
| React B-side workflows | 5 KiB (5120 bytes) |

| 解压产物图 | 字节上限 |
| --- | ---: |
| core 原有导出依赖图 | 1050000 |
| vue 原有导出依赖图 | 450000 |
| react 原有导出依赖图 | 350000 |
| xlsx 原有导出依赖图 | 80000 |
| Core 可选能力新增依赖图 | 350000 |
<!-- bundle-budgets:end -->

0.42.7 的表头说明增加了共享浮层、键盘说明及取消逻辑。与 0.42.6 的同配置归档相比，Core ESM gzip 增加 775 B，`createGrid` 默认入口增加 752 B，两项上限各增加 0.75 KiB。没有配置说明时不绑定表头提示事件。配置后由容器统一处理，读取文案不扫描列或行。

日常只验证运行时代码可执行 `pnpm build:runtime`，跳过耗时的声明汇总；正式包必须执行 `pnpm build:release`，保留 `.d.ts` 但不发布约占旧包 70% 解压空间的 `.map`。项目仍使用 tsup + esbuild：当前瓶颈是 TypeScript 声明汇总，不是 JS 打包，因此没有为了工具潮流迁移到 tsdown。

0.28 没有增加名不副实的 `/lite`：当前可选 Worker、工作流、UI、适配器、编辑器和 XLSX 已是独立子入口，业务 bundler 会按 import tree-shake；再复制一个能力残缺但内核相同的 Lite 入口不会降低实际应用体积，只会制造第二套 API。只有拆分后能在真实 Vue/React 消费样本中稳定减少至少 20% gzip，才会增加该入口。

框架包把 Vue、React、ReactDOM 和 Core 声明为 external/peer dependency，因此 Vue 应用不会打入 React 适配代码，反之亦然。

## 常见性能反模式

1. `onCellClicked` 里同步做重活（改用事件内标记 + rAF/防抖）
2. 每次过滤变更全量 `rows.setData`（用 `filtering.setModel`，管线增量）
3. 在 `getRowHeight` 里做 DOM 测量
4. 对宽表频繁调用 `api.columns.autoSizeAll()`。每次共享至多 100 行已加载样本，各目标列仍独立测量。
