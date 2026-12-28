# @agile-team/mach-table-xlsx

## 0.42.19

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.19

## 0.42.18

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.18

## 0.42.17

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.17

## 0.42.16

### Patch Changes

- 外部保存按钮可等待 `api.editing.commit()` 完成当前编辑校验。Vue 和 React 远程列表可用 `submitQuery(criteria)` 从首页提交条件，后续分页和重试沿用同一条件。修复快速查询、同页请求取消、列头拖动失焦和多指操作的状态问题。减少无行键批量回选、固定列表头布局与批量保存检查的重复扫描，保留 React 控制器的业务查询类型，并提前校验 XLSX 写入器和工作表名称。
- Updated dependencies
  - @agile-team/mach-table@0.42.16

## 0.42.15

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.15

## 0.42.14

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.14

## 0.42.13

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.13

## 0.42.12

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.12

## 0.42.11

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.11

## 0.42.10

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.10

## 0.42.9

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.9

## 0.42.8

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.8

## 0.42.7

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.7

## 0.42.6

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.6

## 0.42.5

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.5

## 0.42.4

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.4

## 0.42.3

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.3

## 0.42.2

### Patch Changes

- @agile-team/mach-table@0.42.2

## 0.42.1

### Patch Changes

- 固定版本组同步至 0.42.1，依赖 Core 0.42.1；XLSX 公开接口与数据格式保持不变。

## 0.42.0

### Minor Changes

- Bound all-matching query row snapshots to the accepted page, batch dirty notifications for multi-cell edits and undo/redo, and unify selected-row markers and white selection controls across themes. Explicit cross-page selections retain their original snapshots; server-wide operations continue to use selectionState.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.42.0

## 0.41.1

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.41.1

## 0.41.0

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.41.0

## 0.40.2

### Patch Changes

- 修复单列调宽影响其他列、取消宽度还原和滚动条引发的布局反跳；保留自动列对真实容器及数据变化的响应。

  紧凑编辑器使用独立工具条，避免确认操作挤压输入；优化主题加载动效、原生滚动条及自动高度末行完整显示。

  修复禁选叶行复用为分组行后复选框残留禁用状态；短表空态按可用高度缩放插画，保留文案与清除筛选操作。
- Updated dependencies
  - @agile-team/mach-table@0.40.2

## 0.40.1

### Patch Changes

- @agile-team/mach-table@0.40.1

## 0.40.0

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.40.0

## 0.39.2

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.39.2

## 0.39.1

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.39.1

## 0.39.0

### Patch Changes

- Updated dependencies [9aa646a]
- Updated dependencies [5eb6beb]
  - @agile-team/mach-table@0.39.0

## 0.38.0

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.38.0

## 0.37.0

### Minor Changes

- 移除内置字典缓存、字典渲染器、专用列适配及对应公共协议。字典等数据插件完全由项目安装和组合，表格只消费普通选项、同步 valueFormatter/valueParser/valueSerializer 和刷新调用；business 入口保留本地语义合计。删除 createCachedDictionary、createDictionaryRenderer、createDictionaryColumn，升级需按指南改为项目层普通列配置。

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.37.0

## 0.36.0

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.36.0

## 0.35.3

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.35.3

## 0.35.2

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.35.2

## 0.35.1

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.35.1

## 0.35.0

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.35.0

## 0.34.2

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.34.2

## 0.34.1

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.34.1

## 0.34.0

### Minor Changes

- Add an optional `/business` entry to Core, Vue and React for explicit dictionary display/parsing/output policies and scoped local semantic totals. Preserve raw typed codes by default, reject ambiguous labels, and keep asynchronous lookup, currency/unit grouping and exact arithmetic under application control. Keep the existing root API and default behavior unchanged; measure the new dependency-free entry separately without raising existing bundle budgets.

  Harden cached dictionary request ownership: share queued and in-flight lookups, invalidate stale generations, settle superseded waiters, bound missing-key caching by TTL/LRU, and isolate cancellation and error observers. Keep all four published packages aligned; XLSX retains its existing API and typed IO behavior.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.34.0

## 0.33.0

### Minor Changes

- Unify column value parsing and serialization, add typed matrix IO and optional bounded import preview/validation, and keep XLSX cell types without a CSV round trip. Harden finite numeric aggregates and typed group identities with safe legacy expansion migration. Skip unrelated local projection work with conservative scalar dependency snapshots, preserve adapter configuration on unrelated updates, own processors per grid, and map oversized scroll ranges into bounded browser coordinates. Add reproducible, separately timed benchmark workloads, example type gates and shared byte-budget documentation.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.33.0

## 0.32.1

### Patch Changes

- Keep advanced keyboard ordering within visible siblings when rows are filtered, while preserving the complete source model, atomic save intent and undo/redo history. Keep all four packages on the same patch version.
- Updated dependencies
  - @agile-team/mach-table@0.32.1

## 0.32.0

### Minor Changes

- Add optional advanced filtering, change review, diagnostics, enterprise preferences, multi-row/tree ordering with persisted undo/redo, route-based server grouping, multi-range selection and bounded Pivot/formula/chart workspaces. Vue and React expose the same optional subpaths from a single installed adapter package.

  Unify internal resource ownership and cover initialization failure, KeepAlive, async unmount and StrictMode. Protect in-progress edits and stale asynchronous responses; complete the remote cache fault matrix and initial visible block loading. Keep existing default runtime and CSS budgets, and measure the new optional entries separately.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.32.0

## 0.31.2

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.31.2

## 0.31.1

### Patch Changes

- @agile-team/mach-table@0.31.1

## 0.31.0

### Patch Changes

- ba9bb12: Fix tree expansion clicks when range selection is enabled, give tree controls a fixed footprint so labels remain readable, and show an active-column guide with live pixel width while resizing.
- Updated dependencies
- Updated dependencies [ba9bb12]
  - @agile-team/mach-table@0.31.0

## 0.30.1

### Patch Changes

- Fix responsive column width budgeting so pinned panes are subtracted once and vertical scrollbar space is respected. In fit layout, preserve measured content widths as responsive bases across resizing, column definition updates, and state persistence; keep utility widths and explicit manual resizing intact. Normal-layout auto sizing remains unchanged.
- Updated dependencies
  - @agile-team/mach-table@0.30.1

## 0.30.0

### Minor Changes

- Add an opt-in server export request snapshot for filtered and cross-page selected data. Preserve all existing grid, CSV, XLSX, toolbar, rendering, and editing behavior; clarify remote export scope and add scenario-oriented documentation.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.30.0

## 0.29.2

### Patch Changes

- Publish the extension with a registry-resolved Core dependency instead of leaking the internal workspace protocol.
- Updated dependencies
  - @agile-team/mach-table@0.29.2

## 0.29.1

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.29.1

> `0.28.1` below records an internal implementation milestone folded into
> `0.29.1`; it was not published as a separate npm version.

## 0.28.1

### Patch Changes

- Keep body-mounted filters, column workbenches, menus, drawers, tooltips and column-drag previews scoped to the owning grid theme; align selection-column header and row checkboxes; and add a bounded visual column-drag preview.

  Keep cell editors mounted across pointer and focus changes, prevent IME composition Enter events from committing, and require the inline confirm/cancel controls or an explicit keyboard command to finish the edit transaction.

  Tree-shake package metadata so the browser runtime embeds only the public version string rather than the complete package manifest.

  Treat official utility and renderer-only columns as intentional display columns so row actions do not emit misleading development warnings.
- Updated dependencies
  - @agile-team/mach-table@0.28.1

## 0.28.0

### Patch Changes

- Keep the optional XLSX bridge aligned with the governed 0.28 Core release; the workbook engine remains external and optional.
- Updated dependencies:
  - @agile-team/mach-table@0.28.0

## 0.25.0

### Patch Changes

- Keep the optional XLSX extension aligned with the 0.25 state and API contracts.
- Updated dependencies:
  - @agile-team/mach-table@0.25.0

## 0.24.0

### Patch Changes

- Update the optional XLSX bridge to consume the canonical Core row, selection and IO domains without adding workbook runtime code to normal table pages.
- Updated dependencies:
  - @agile-team/mach-table@0.24.0

## 0.23.0

### Patch Changes

- Keep the optional XLSX bridge aligned with the governed 0.23 Core release without adding workbook code to the default bundle.
- Updated dependencies:
  - @agile-team/mach-table@0.23.0

## 0.19.1

### Patch Changes

- Publish the optional XLSX integration guide as npm registry README metadata.
- Updated dependencies:
  - @agile-team/mach-table@0.19.1

## 0.19.0

### Patch Changes

- Keep the optional XLSX bridge synchronized with the 0.19 Core API line without adding workbook code to the default grid bundle.
- Updated dependencies:
  - @agile-team/mach-table@0.19.0

## 0.18.1

### Patch Changes

- Keep the optional extension on the verified synchronized 0.18.1 package line.
- Updated dependencies
  - @agile-team/mach-table@0.18.1

## 0.18.0

### Patch Changes

- Keep the optional XLSX bridge aligned with the 0.18 Core API and fixed workspace release line.
- Updated dependencies
  - @agile-team/mach-table@0.18.0

## 0.15.0

### Minor Changes

- Make interactive column resizing an explicit opt-in, harden pointer cancellation and runtime toggling, persist completed width changes exactly once, preserve responsive automatic/flex widths across state restoration, expose a safe single-column width API, and synchronize framework examples and integration documentation.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.15.0

## 0.14.0

### Minor Changes

- Deliver the 0.14 usability release: shared application configuration, compact row keys, automatic full-state persistence, explicit error and auto-height layouts, framework-neutral commands, resilient row-action saves, Vue/React controllers and remote workflows, optional standard toolbars, stronger consumer type gates, and synchronized examples and documentation.

### Patch Changes

- Updated dependencies
  - @agile-team/mach-table@0.14.0

## 0.13.0

### Minor Changes

- Add an optional engine-agnostic XLSX import/export bridge.
- Support lazy engine loading so Excel code never enters Core or normal framework chunks.
- Reuse Core CSV serialization/import rules for formula protection, column selection and safe field mapping.

### Patch Changes

- Align npm author metadata with the package license and authorization documentation.
