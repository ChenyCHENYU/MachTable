# @agile-team/mach-table

## 0.42.19

### Patch Changes

- 修复键盘移至可视区域外的表头后，自动横向滚动导致说明立即消失的问题。手动滚动仍会收起提示。

## 0.42.18

### Patch Changes

- 修复旧保存回执干扰同 ID 新行、回滚残留撤销记录及编辑器读取失败时部分提交的问题。无效列操作不再中断输入，分组列的拖动和键盘移动共用组内位置。宽表列设置保留控件、焦点和滚动位置。

- 表头取消全选仅作用于当前展示范围。数据刷新后重新核对禁选行，筛选面板完整保留组合条件和当前页缺失的候选值。Vue 和 React 共享远程选择逻辑，修复修改条件后立即查询的竞态及 React 重挂后排序、筛选显示不同步的问题。

## 0.42.17

### Patch Changes

- 优化宽表列设置，打开面板和搜索时按组一次计算列移动位置。键盘导航现在会将预渲染的目标列头滚入视口，并在超宽或超高单元格内保留阅读位置。

- 修复树表刷新后禁选父行被选中的问题。分块数据源使用 Shift 跨区间勾选时仅处理已加载的行。
- 自定义单元格提示会在悬停延迟结束后读取当前值。集合筛选会合并重复选项，并区分数字、字符串和空值。

## 0.42.16

### Patch Changes

- 外部保存按钮可等待 `api.editing.commit()` 完成当前编辑校验。Vue 和 React 远程列表可用 `submitQuery(criteria)` 从首页提交条件，后续分页和重试沿用同一条件。修复快速查询、同页请求取消、列头拖动失焦和多指操作的状态问题。减少无行键批量回选、固定列表头布局与批量保存检查的重复扫描，保留 React 控制器的业务查询类型，并提前校验 XLSX 写入器和工作表名称。

## 0.42.15

### Patch Changes

- 修正 Vue 表格配置与列 helper 的渲染类型，保留行数据、字段路径和值类型推断；Vue helper 继续复用 Core 实现，不增加运行时包装。

  查询工作流为实际返回的 bindings 保留完整服务端分页类型，兼容已有宽类型 mock。Vue Controller 在明确传入 query 时提供非空查询类型，外部 loading=false 不再掩盖查询加载状态。

  Vue 表格重新绑定时恢复存续查询的筛选与排序条件，避免手动查询和空筛选被替换实例的旧状态覆盖；配置注入沿用上级来源并减少无用默认引用。

## 0.42.14

### Patch Changes

- 新增 `api.filtering.clear()`，一次清除列筛选、高级筛选和快速搜索，并合并筛选事件与远程查询。

  Vue 和 React 的 `reveal()` 支持指定同页及跨页的滚动位置。旧调用方式与默认居中行为保持兼容。

## 0.42.13

### Patch Changes

- 分页总条数统一靠左。`pagination.variant: "numbered"` 提供可点击的有限数字页码，`"classic"` 保留原有翻页操作。两种模式支持窄容器布局，切换样式保留当前页和页长。

## 0.42.12

### Patch Changes

- Add `api.view.resetInteraction()` to clear row and range selection and return to the first page and row while preserving the column layout, filters, and sorting.

## 0.42.11

### Patch Changes

- 修复行数据替换后工具栏读取旧选中记录的问题。稳定行键继续保留仍存在的勾选项，删除记录后自动清理选择。远程工作流继续遵循各自的跨页勾选规则。行列结构变化后会清理失效的单元格范围，避免批量操作落在错误单元格。

## 0.42.10

### Patch Changes

- 矮分栏的高度调整合并到现有的渲染帧。连续拖动、恢复自然高度或切换布局时，避免在 ResizeObserver 回调内改变宿主高度导致循环警告。

## 0.42.9

### Patch Changes

- 固定高度的分栏缩到表格默认最小高度以下时，表格跟随可用高度，避免底部的横向滚动条和分页被外层裁切。无固定高度的宿主继续保留最小高度，自适应高度布局继续随内容展开。

## 0.42.8

### Patch Changes

- 统一主动拟合、自动布局和调宽的表头最小宽度。宽度预算不足时保留最小宽度并横滚。内容测宽优先覆盖当前页及远程视口中的已加载记录。隐藏宽表在零宽时跳过中心列挂载，已渲染的表格临时隐藏时保留编辑草稿。
- 业务列类型沿用表格默认对齐，分组表头标题默认居中。单列可继续显式指定对齐。
- 固定高度分栏里的 Vue 和 React 宿主继承可用高度，避免横向滚动条和分页被外层面板裁切。内容自适应高度仍按行数展开。

## 0.42.7

### Patch Changes

- 通过 `headerTooltips` 一次配置表头说明。按字段或列 ID 匹配，支持异步更新、标题悬停和键盘聚焦。说明与列工具共用表格主题，适配弹窗和虚拟表头。已有单列 `headerTooltip` 继续优先。
- 分组表头空白处可穿透，跨层独立表头可正确接收鼠标悬停、点击和拖宽。

## 0.42.6

### Patch Changes

- 隔离不同偏好作用域的待保存状态，避免切换账号或视图时串写列布局。保存回调重复调用销毁时只触发表格销毁事件一次。
- Vue 和 React 的编辑定位按稳定行 ID 切换客户端分页，进入编辑前复核当前目标。
- 右键菜单在目标失效后关闭。弹窗中的列拖拽预览随指针移动，并支持经过缩放的弹窗。
- 筛选条件下拉菜单翻转后允许覆盖本列筛选图标，表头过渡结束时父筛选面板保持打开。
- 固定尺寸表格缩窄时复用保留单元格，批量自适应列宽时复用同一份数据样本。
- 横向滚动和调整容器宽度时，虚拟表头复用仍在窗口内的列与分组。无合并列的表体只布局和挂载新进入窗口的单元格，保留已有控件的焦点。有合并列时按起始列索引查找跨窗口的单元格。
- 宽表的固定行和合计行复用正文的列窗口，横向滚动时对齐对应列。分组表头复用分区内的列边界，连续拖宽时无需重新遍历分组叶列。
- 自定义表头在批处理中隐藏或固定列时，旧窗口保持到新布局就绪，只清理尚未挂载的临时渲染器。
- 树节点加载取消后立即结束调用方等待，忽略迟到的加载结果。
- 旧编辑校验和自定义浮层的清理回调只能作用于原会话。横滚中清理单元格若触发换列或销毁，旧窗口立即停止更新。筛选结果为空时，重新布局会保留清除筛选按钮及其焦点。
- 修改审阅按稳定行 ID 定位，客户端可自动切换到记录所在页，分组行和展开明细也计入实际分页。
- 常规测宽按需取样，固定列宽和与本次刷新无关的列无需取样。视口变化时复用列宽相同的固定行及合计布局。
- 合计回调换列或销毁表格后，旧计算停止写入，保留当前合计结果。

## 0.42.5

### Patch Changes

- 统一弹窗内表头与行操作浮层的挂载、定位和焦点恢复。修复懒加载子项继承勾选状态、服务端受控拖拽意图和配置继承，保留显式 `false`。受控分页与远程查询共同校验并提交数据、页码和选中状态，Vue 与 React 首次查询及页大小初始化沿用明确的配置优先级。横向滚动复用共享列宽索引，最新视口优先加载。数据更新与自动测宽共用一次正文和合计刷新，拖宽松手时按最终列宽计算合计。
- 远程块缓存按访问顺序淘汰，无需对缓存块重新排序。多行粘贴复用数据列映射，CSV 与剪贴板共用单元格转义，列标题在表头、测宽、列工具和导出中使用统一回退规则。
- 表格容器尺寸变化时，仍归属同一数据行的自定义单元格控件保留键盘焦点。

## 0.42.4

### Patch Changes

- 内置分页可选跳页，支持键盘提交，沿用本地与服务端分页协议。
- 可独立配置点行联动和复选框批量勾选。
- Vue 和 React 远程查询保留完整响应类型，动态列与汇总可直接从已接受的结果读取。
- 默认加载态在表格布局刷新时重用 DOM，避免动画反复重启。

## 0.42.3

### Patch Changes

- 修复弹窗内列设置、筛选和选项下拉被遮盖的问题。面板按锚点可用空间限高，滚动时跟随可见按钮，按钮滚出视口后自动关闭。键盘打开时聚焦首项，执行或关闭后恢复焦点；筛选输入避开输入法选词提交。筛选状态通过图标与提示展示，避免挤占列宽或挡住列工具。

## 0.42.2

### Patch Changes

- 随 Vue 查询生命周期修复同步固定版本，Core 行为和公开接口沿用 0.42.1。

## 0.42.1

### Patch Changes

- 超宽列、合并格及左侧部分滚出的输入按可见分区定位，实际调宽、容器变化和虚拟重排保留焦点、选区及草稿。
- 隐藏跨度统一释放编辑器与 DOM，保留整行草稿；晚到校验、销毁回调和旧绘制不会覆盖新会话。
- 自定义编辑器清理先解除旧挂载、会话和提交 Promise 的归属，避免重复销毁或新编辑会话丢失。
- 修正 Date 初始化及 force 刷新的全列、选列、合并路径，保留活动编辑器。
- 复用列前缀、可编辑判断与按需图标，移除内部死返回；默认消费入口预算经确认调整为 81.25 KiB，其余门槛不变。

## 0.42.0

### Minor Changes

- Bound all-matching query row snapshots to the accepted page, batch dirty notifications for multi-cell edits and undo/redo, and unify selected-row markers and white selection controls across themes. Explicit cross-page selections retain their original snapshots; server-wide operations continue to use selectionState.

## 0.41.1

### Patch Changes

- 修复手动缩列后中心行背景重复扣除固定区宽度的问题，保持斑马纹、选中态和右固定区连续。

  纯文本及字符串渲染结果使用可复用的收缩文本节点，窄列保留开头并在尾部省略；完整提示、编辑指示、跨行居中及自定义渲染器保持独立。沿用既有虚拟化、性能和 81 KiB 体积门槛。

## 0.41.0

### Minor Changes

- 默认启用智能列宽布局：普通自动列以完整表头和有界内容测量为基准，空间充足时按基准比例分配余量，空间不足时保留基准宽度并横向滚动。序号、选择、展开、拖动和操作等结构列保持紧凑，默认不参与分配或列宽拖动；显式 normal、fit 与单列宽度/边界继续生效。

  修复零横向位移及最小/最大宽度边界的无效拖动误改自动模式的问题；有效手动调宽只改变目标列，完整表头下限和取消恢复语义保持一致。

## 0.40.2

### Patch Changes

- 修复单列调宽影响其他列、取消宽度还原和滚动条引发的布局反跳；保留自动列对真实容器及数据变化的响应。

  紧凑编辑器使用独立工具条，避免确认操作挤压输入；优化主题加载动效、原生滚动条及自动高度末行完整显示。

  修复禁选叶行复用为分组行后复选框残留禁用状态；短表空态按可用高度缩放插画，保留文案与清除筛选操作。

## 0.40.1

### Patch Changes

- 修复跨行合并格被后续行背景遮盖的问题。显示行按逻辑顺序建立稳定绘制层，固定区与中间区在滚动回收后继续正确显示合并内容，并保留自定义单元格层级。

## 0.40.0

### Minor Changes

- 内置主列表与明细展示场景。Vue/React 不传 preset 时默认 list；detail 将纯文字表头、只读默认、原生内容高度与 330px 上限收进包内。主题和密度继续继承通用配置，单表属性优先，同名项目预设保持完整优先；可用既有 createMachTablePreset("detail", overrides) 显式继承，false 可退出场景默认值。

  切换场景时将布局、分页和列默认值明确回退，保留业务排序、筛选与选择；非交互表头不再显示排序图标或手形光标，程序排序与无障碍排序信息保留。

## 0.39.2

### Patch Changes

- 补齐整行编辑的输入法组合态保护、字体加载后的尺寸缓存失效，以及树数据替换前的深度与循环校验。异常候选保留已有数据、草稿、选择、撤销和重载快照。动态列与数据先确定列宽再测高，避免重复测量。普通字段的自动测高事务改为局部更新，上下文取值与格式化回调保留完整失效，保持浏览器真实高度。运行时空分页配置回退默认值。操作菜单和抽屉中的图标标签按安全文本显示；列拖拽按当前表头记录定位，兼容特殊列 ID 并保留固定分区边界。

  Vue/React 远程查询取消后及时结束等待，重复行 ID 响应保留上一份有效状态。Worker 复用隔离请求身份，释放实例时取消未完成任务，并清理迟到取消记录。复用既有国际化与生命周期清理机制，保持业务 API 和使用侧配置。

## 0.39.1

### Patch Changes

- 修复空值连续编辑后的原始值追踪与回滚，并让程序化选中遵守复选框的行资格规则。宽表快速搜索限制增量快照的占用，横向滚动只保留视口附近的列及必要的合并锚点。自动高度表在数据大幅缩减后释放多余的行节点和渲染器。

  自动换行按浏览器实际排版测高，字体变化后更新缓存；变高行的普通内容事务复用高度索引。修复异步校验期间排序导致继续编辑错误行、单选模式允许多选、当前页选择残留旧页数据，以及动态列刷新恢复已取消初始排序的问题。

## 0.39.0

### Minor Changes

- 5eb6beb: Keep newer row snapshots safe from queued writes and stale edit history. Grow short auto-height grids when data arrives and cap the body with `maxBodyHeight` for longer results. Distinguish local filter results in the built-in empty state and offer a single clear action. Scope content sizing to affected columns and sampled rows, improve schema editing and column reset, and keep toolbar search and server requests in sync.

### Patch Changes

- 复用网格更新、筛选计划、拖拽监听和视口定位逻辑。保留原有 Core 消费体积预算。

- 9aa646a: Clear stale rows from every pane when an auto-height table shrinks to a smaller nonempty result. The remaining rows retain their measured heights.

## 0.38.0

### Minor Changes

- Vue 和 React 组件默认显示序号并保留内置分页。使用 `rowNumber: false` 关闭自动序号，已声明的序号列保留原配置。Core `createGrid()` 可通过 `rowNumber: true` 启用自动序号。数字列默认居中，显式对齐设置继续生效。

  动态更新列时保留同一报表的用户列偏好，清理已删除列的筛选，并在异步表头就绪后恢复持久化状态。新增接口同时返回列和行的 Vue 接入示例。

- 首批列与数据同时到达时，将同步列布局恢复并入本次数据更新。分组 Schema 生成预先索引分组字段，避免随列数重复扫描组定义。

- 横向虚拟滚动在表格内共享列窗口，复用池中行的现有单元格。筛选弹窗直接维护选择，避免在每次勾选时序列化整组数据。精简内部 API 转发，继续执行现有包体门禁。

## 0.37.0

### Minor Changes

- 移除内置字典缓存、字典渲染器、专用列适配及对应公共协议。字典等数据插件完全由项目安装和组合，表格只消费普通选项、同步 valueFormatter/valueParser/valueSerializer 和刷新调用；business 入口保留本地语义合计。删除 createCachedDictionary、createDictionaryRenderer、createDictionaryColumn，升级需按指南改为项目层普通列配置。

## 0.36.0

### Minor Changes

- 完善可选 business 字典列的布尔与多值翻译，保持严格编码、未知历史值回显和默认导入导出原码；通过公开结构协议衔接共享字典源，不增加缓存、请求或 UI 依赖。

## 0.35.3

### Patch Changes

- 修复自动高度表格空态、加载态和错误态被压扁的问题，恢复数据后及时释放展示空间；明确小明细自然高度与大表虚拟视口的使用边界。

## 0.35.2

### Patch Changes

- 原生单元格按钮、链接、输入控件及 contenteditable 保留自身键盘和剪贴板行为，修复 Enter/空格被表格导航拦截的问题。复制与剪切共用管道，快捷键判断及监听注册/移除统一收敛，保留已有编辑、选择和撤销语义及体积门禁。

## 0.35.1

### Patch Changes

- 默认完整展示列头，统一保护初始布局、fit、列宽状态、API 与交互调宽的标题及控件宽度；内容测宽上限不再截断标题，保留表格内部横向滚动与独立单元格省略。

## 0.35.0

### Minor Changes

- 未指定宽度的数据列默认有界抽样内容测宽，复用每表测量缓存并尊重显式、手动和状态恢复宽度。增加精简 status 列配置，复用主题状态标签、字典文字和自定义颜色；保持原始数据及导出政策不变。简化 flex 余量分配并覆盖自动限宽与手动调宽边界。

## 0.34.2

### Patch Changes

- 修复原生焦点恢复及 scrollIntoView 让左右冻结区产生独立滚动、与正文行错位的问题；冻结区保留裁剪并由正文视口统一管理滚动。

## 0.34.1

### Patch Changes

- Refine the built-in no-rows state with a layered, theme-aware table illustration and clearer title/help text. Preserve locale overrides, safe text rendering and custom overlays.

## 0.34.0

### Minor Changes

- Add an optional `/business` entry to Core, Vue and React for explicit dictionary display/parsing/output policies and scoped local semantic totals. Preserve raw typed codes by default, reject ambiguous labels, and keep asynchronous lookup, currency/unit grouping and exact arithmetic under application control. Keep the existing root API and default behavior unchanged; measure the new dependency-free entry separately without raising existing bundle budgets.

  Harden cached dictionary request ownership: share queued and in-flight lookups, invalidate stale generations, settle superseded waiters, bound missing-key caching by TTL/LRU, and isolate cancellation and error observers. Keep all four published packages aligned; XLSX retains its existing API and typed IO behavior.

## 0.33.0

### Minor Changes

- Unify column value parsing and serialization, add typed matrix IO and optional bounded import preview/validation, and keep XLSX cell types without a CSV round trip. Harden finite numeric aggregates and typed group identities with safe legacy expansion migration. Skip unrelated local projection work with conservative scalar dependency snapshots, preserve adapter configuration on unrelated updates, own processors per grid, and map oversized scroll ranges into bounded browser coordinates. Add reproducible, separately timed benchmark workloads, example type gates and shared byte-budget documentation.

## 0.32.1

### Patch Changes

- Keep advanced keyboard ordering within visible siblings when rows are filtered, while preserving the complete source model, atomic save intent and undo/redo history. Keep all four packages on the same patch version.

## 0.32.0

### Minor Changes

- Add optional advanced filtering, change review, diagnostics, enterprise preferences, multi-row/tree ordering with persisted undo/redo, route-based server grouping, multi-range selection and bounded Pivot/formula/chart workspaces. Vue and React expose the same optional subpaths from a single installed adapter package.

  Unify internal resource ownership and cover initialization failure, KeepAlive, async unmount and StrictMode. Protect in-progress edits and stale asynchronous responses; complete the remote cache fault matrix and initial visible block loading. Keep existing default runtime and CSS budgets, and measure the new optional entries separately.

## 0.31.2

### Patch Changes

- Unify editing, clipboard, clearing and fill validation, cancel stale async input, retain unsaved remote rows across cache eviction, and isolate framework workflows across grid replacement. Compile filter metadata once per refresh and preserve stable sorting when saved columns no longer exist, without adding public configuration or runtime dependencies.

## 0.31.1

### Patch Changes

- Keep the fixed package group aligned with the Vue keyed-remount lifecycle fix. Core behavior is unchanged.

## 0.31.0

### Minor Changes

- Add optional, first-match rowStyleRules with theme-aware tones and custom colors across virtual and pinned rows. Improve row ordering with themed handles, cross-pane drop feedback, position previews, edge scrolling, pointer cancellation and keyboard moves. Reject automatic ordering for sorted, grouped, tree, remote and externally processed data; keep event-only intent available for flat external data. Row drag events now run after managed moves and expose targetIndex/applied while retaining the legacy toIndex insertion boundary.

  Preserve existing bundle budgets by minifying unambiguous TypeScript-private implementation properties and shipping a minified stylesheet at the unchanged CSS import path. Public and string-addressed property names remain reserved.

### Patch Changes

- ba9bb12: Fix tree expansion clicks when range selection is enabled, give tree controls a fixed footprint so labels remain readable, and show an active-column guide with live pixel width while resizing.

## 0.30.1

### Patch Changes

- Fix responsive column width budgeting so pinned panes are subtracted once and vertical scrollbar space is respected. In fit layout, preserve measured content widths as responsive bases across resizing, column definition updates, and state persistence; keep utility widths and explicit manual resizing intact. Normal-layout auto sizing remains unchanged.

## 0.30.0

### Minor Changes

- Add an opt-in server export request snapshot for filtered and cross-page selected data. Preserve all existing grid, CSV, XLSX, toolbar, rendering, and editing behavior; clarify remote export scope and add scenario-oriented documentation.

## 0.29.2

### Patch Changes

- Align the fixed release group after correcting framework adapter publish artifacts; no Core runtime behavior changed.

## 0.29.1

### Minor Changes

- Polish the framework-neutral grid for production data workspaces: unify native selects behind an accessible themed listbox, stabilize cell and row editing, localize editor labels, restore utility-column ordering and alignment, add compact skeleton loading and illustrated empty states, refine header and selection visuals, and coalesce drag, scroll and resize work without changing existing configuration contracts.

> `0.28.1` below records an internal implementation milestone folded into
> `0.29.1`; it was not published as a separate npm version.

## 0.28.1

### Patch Changes

- Keep body-mounted filters, column workbenches, menus, drawers, tooltips and column-drag previews scoped to the owning grid theme; align selection-column header and row checkboxes; and add a bounded visual column-drag preview.

  Keep cell editors mounted across pointer and focus changes, prevent IME composition Enter events from committing, and require the inline confirm/cancel controls or an explicit keyboard command to finish the edit transaction.

  Tree-shake package metadata so the browser runtime embeds only the public version string rather than the complete package manifest.

  Treat official utility and renderer-only columns as intentional display columns so row actions do not emit misleading development warnings.

  Make checkbox selection cells fill and center within the complete row, keep utility selection cells outside data-range focus, synchronize selected-row visuals and ARIA state immediately, render complete range borders, allow one-click switching between editable cells with validation protection, preserve full-row input focus, style confirm/cancel actions with semantic success/danger feedback, and support select editors with separate localized labels and stored values.

  Let `rowActionsColumn.onEdit` delegate the default edit action to a host modal or drawer, while retaining opt-in full-row editing when the callback is omitted. Overflow actions now default to the desktop-friendly `…` menu.

  Replace the operating-system-native filter operator popup with an accessible, keyboard-friendly listbox to avoid compositor flashes and platform-dependent styling. Refine header contrast, sorted-column feedback and filter/menu affordances without changing filtering APIs or stored filter models.

  Unify filter, cell-editor, pagination, column-workbench and framework-toolbar selects behind one themed, keyboard-accessible listbox so every dropdown avoids native-popup flashes while retaining the hidden native change contract. Replace ambiguous header ellipses with a dedicated column-tools glyph, and let utility presets suppress that trigger through `suppressColumnMenu`.

  Center headers and cell content by default while preserving explicit per-column alignment. Keep non-movable selection, index and action columns in their declared panes and order when restoring persisted state, and center the index renderer consistently.

## 0.28.0

### Minor Changes

- Eliminate all 31 historical complexity allowances while retaining the strict per-function ceiling of 15; configuration, rendering, selection, filtering, layout and interaction paths now use focused internal units.
- Preserve the frozen 0.25 public API snapshot and existing runtime behavior while strengthening maintainability before real-project adoption.
- Keep set-filter selections stable while searching, distinguish numeric/string/null values with the same label, and prevent column-menu pointer presses from entering the column-drag path.

## 0.25.0

### Minor Changes

- Enforce persistence sections before both storage and restoration, keep column layout independent from sorting, ignore late async loads after user interaction, and serialize/coalesce asynchronous saves.
- Report invalid v2 state through stable diagnostics and remove the obsolete column-only store implementation so GridState remains the only persistence contract.
- Remove the pre-adoption `ActionItem.danger` and implicit dark-theme class aliases in favor of the canonical `variant` and `theme` options.
- Expand API governance to snapshot high-risk configuration, column, state, action and framework workflow contracts.

## 0.24.0

### Minor Changes

- Replace the duplicate flat command surface with one frozen `GridApi` organized into twelve responsibility-focused domains; keep only lifecycle, configuration, events and batching at the root.
- Unify stable row identity under `rowKey`, state restoration under GridState v2, and automatic persistence under `persistence: { key, sections, store, debounceMs }`.
- Prevent instance data and persistence identity from entering application defaults/presets, remove mutable process-wide component registration, and expose a narrow adapter bridge for official framework packages.
- Remove unused compatibility aliases and internal implementation exports before 1.0, while extending API signature and semantic governance tests.

## 0.23.0

### Minor Changes

- Establish API Governance V3 with eight lazy, responsibility-focused domain facades, cross-package signature snapshots and an explicit stable/experimental/internal policy while preserving the 0.x flat compatibility surface.
- Commit runtime option patches through one scheduler batch and skip the full local row pipeline for safe update-only transactions; sorted, filtered, grouped, tree, spanned and variable-height models retain the conservative full path.
- Bound random-access datasource concurrency, prioritize explicit loads and scroll-direction prefetch, add retry jitter and expose active/queued request diagnostics.
- Share browser Long Tasks observation across grid instances, strengthen 100k-row/500-column/continuous-scroll/lifecycle gates, and add semantic API/resource contract tests.
- Add fast runtime-only and map-free release builds plus publishable artifact budgets, reducing installed package size without changing consumer code.

## 0.19.1

### Patch Changes

- Embed the synchronized package README into npm registry metadata and add a release gate that prevents empty package-page documentation.

## 0.19.0

### Minor Changes

- Add coalesced `api.batch()` updates, targeted `refreshCells`, discoverable domain APIs and a checked public API snapshot while retaining all flat 0.x methods.
- Replace linear horizontal and variable-row geometry work with prefix/binary and Fenwick indexes; add root containment, stronger teardown and layout/model/long-task/heap diagnostics.
- Add opt-in random-access datasource blocks with request deduplication, cancellation, retry, adjacent prefetch, LRU eviction, loading rows and cache diagnostics.
- Add an optional CSP-safe `/worker` data processor subpath, standard serializable field processor and feature dependency semver ranges without putting Worker runtime code in the default entry.
- Expand performance, complexity, API, unit, package and documentation gates for the 0.19 contracts.

## 0.18.1

### Patch Changes

- Keep the synchronized package line on the verified 0.18.1 release and extend release validation to execute every framework adapter through both ESM and CommonJS entry points.

## 0.18.0

### Minor Changes

- Add metadata-driven runtime option sanitization and dependency-aware `GridFeature` manifests with version, requirement, conflict, cycle isolation and active-feature diagnostics.
- Add bounded nested advanced filters, GridState v1→v2 migration, safe named-view stores and explicit preference/business-state separation.
- Add snapshot-safe detailed batch saves with validation failures and version conflicts, plus conflict-resolution helpers that preserve edits made while a request is in flight.
- Add in-place cell renderer refresh and bounded viewport performance metrics with average, P95, long-render and rendered-range evidence.
- Harden persisted state and filter normalization against malformed, cyclic and oversized JavaScript/JSON input while reducing tracked complexity debt.

## 0.15.0

### Minor Changes

- Make interactive column resizing an explicit opt-in, harden pointer cancellation and runtime toggling, persist completed width changes exactly once, preserve responsive automatic/flex widths across state restoration, expose a safe single-column width API, and synchronize framework examples and integration documentation.

## 0.14.0

### Minor Changes

- Deliver the 0.14 usability release: shared application configuration, compact row keys, automatic full-state persistence, explicit error and auto-height layouts, framework-neutral commands, resilient row-action saves, Vue/React controllers and remote workflows, optional standard toolbars, stronger consumer type gates, and synchronized examples and documentation.

## 0.13.0

### Minor Changes

- Add a searchable built-in column workbench with visibility, pinning, ordering, sizing, reset and a headless item API for custom drawers.
- Add cancellable, deduplicated lazy tree loading with atomic subtree replacement, loading/error state, retries and lifecycle events.
- Add public workbench, lazy-tree and data-source error contracts while retaining the 0.x `openColumnPanel` compatibility alias.
- Consolidate the completed 0.10—0.13 product route without freezing the 1.0 API.

### Patch Changes

- Align npm author metadata with the copyright holder named in the package license: ChenyCHENYU (Agile Team).

## 0.10.0

### Minor Changes

- Add layered application presets, semantic column types, batched TTL/LRU dictionaries and central action permission/confirmation/error policies.
- Add controlled server pagination, typed option reads/writes, query-wide selection rules and partial-success change saving.
- Add versioned/migratable column preference storage, runtime GridOption validation with spelling suggestions, and automatically managed feature resources.
- Add Vue-native lifecycle support for renderer/overlay cleanup and constrained automatic column fitting in Core.
- Minify production artifacts with source maps, reducing the complete Core ESM gzip footprint below the existing 80 KB budget.

## 0.9.1

### Patch Changes

- Replace the MIT terms with the MachTable Source-Available License 1.0. Any use from this version requires prior written authorization from the copyright holder.
- Add an evidence-based AG Grid, Vxe-Table, Surely Table, Handsontable, RevoGrid and VTable gap analysis with benchmark and versioned delivery plans.

## 0.9.0

### Minor Changes

- Add versioned full-grid state capture/restore, typed column helpers, reusable enterprise presets, readiness promises, stable diagnostics/error codes, and atomic runtime option updates.
- Add row and column virtualization hardening, ordered async transaction batching, datasource retry with cancellation, lifecycle leak checks, and 100k-row/100-column performance gates.
- Add async edit validation plus dirty-row tracking, rollback, save snapshots, and safe acknowledgement of edits made while a save is in flight.
- Add polished cell edit affordances and confirm/cancel controls, transactionally staged full-row editing with per-cell/cross-field validation, setter rollback and grouped undo, plus row editing lifecycle APIs/events.
- Add arbitrary and row-aware action columns with semantic icon states, async/disabled actions, and menu, drawer or fully-inline overflow modes.
- Complete grid/treegrid ARIA metadata, active-descendant focus, header/body keyboard navigation, editable-cell Tab escape, and cross-browser interaction coverage.
- Add package export/consumer type gates and canonical `MachTable` APIs while retaining deprecated `RobotGrid` aliases throughout 0.x.

## 0.5.0

### Minor Changes

- Add production-ready loading strategies: Vue now supports typed synchronous and asynchronous global plugins with explicit preloading, while React exposes its component as the package default for direct `React.lazy` integration. Documentation and examples now cover local, global, route-level, SSR and lazy-loading adoption patterns.

## 0.4.1

### Patch Changes

- Simplify framework adoption to one package: Vue and React adapters now install the matching core automatically, re-export its complete public API and types, and expose framework-local stylesheet entry points.

## 0.4.0

### Minor Changes

- Harden renderer lifecycles, infinite datasource cancellation and unknown-total loading,
  CSV/path security, runtime option updates, error reporting, framework adapter reactivity,
  package exports, tests, documentation, and CI/release verification.

  Add shared runtime option metadata, complete Vue/React prop synchronization,
  per-grid component registries, composable GridFeature lifecycles, typed/narrow service
  boundaries, safe overlay content defaults, coverage/E2E gates, and gzip size budgets.
  Overlay strings now render as text by default; trusted legacy HTML must opt in with
  `allowUnsafeOverlayHtml`, while HTMLElement factories remain the recommended path.
