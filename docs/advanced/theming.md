# 主题与密度

MachTable 的视觉体系由 **分层设计令牌** 驱动：全部样式限定在 `.mach-root` 作用域内，客户可按三种深度定制，与宿主 UI 库零冲突。

## 令牌分层

```
基础令牌（primitive）      语义色 / 圆角 / 阴影 / 间距 / 字号 —— 客户品牌层通常只改这里
        ↓ 派生
组件变量（component）      表头/行/斑马纹/焦点 等 --mach-* 变量引用基础令牌
        ↓ 组合
结构类名（anchor）         .mach-header-cell / .mach-row--selected … 精确样式锚点
```

## 完整变量表

### 品牌与语义色

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `--mach-primary` | `#2563eb` | 主色：选中/焦点/排序指示/填充柄/链接 |
| `--mach-primary-weak` | `#dbeafe` | 主色弱底（徽标/过滤 tag） |
| `--mach-success` / `--mach-warning` / `--mach-danger` / `--mach-info` | `#16a34a` / `#d97706` / `#dc2626` / `#0284c7` | 语义色（statusTag 等预设、操作按钮 danger 态） |

### 边框与线条

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `--mach-border-color` | `#e6eaf0` | 外框/表头分隔 |
| `--mach-row-border-color` | `#eef1f6` | 行分隔线（更淡，留白质感） |
| `--mach-cell-border-color` | `transparent` | 纵向网格线（`showCellBorders` 时覆盖） |
| `--mach-border-width` | `1px` | 通用线宽（0.5px 细线质感可覆写） |
| `--mach-header-border-width` | `1px` | 表头底线宽 |
| `--mach-header-accent-color` | `#d9e1eb` | 表头强调底线色 |

### 底色与前景

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `--mach-header-bg` / `--mach-header-group-bg` | `#f4f7fb` / `#edf2f8` | 普通表头与分组表头底色 |
| `--mach-header-fg` | `#344054` | 表头文字 |
| `--mach-body-bg` / `--mach-body-fg` | `#ffffff` / `#26303f` | 表体底/文字 |
| `--mach-row-hover-bg` / `--mach-row-selected-bg` / `--mach-zebra-bg` | `#f6f8fa` / `#eff6ff` / `#fafbfd` | 悬停/选中/斑马纹 |
| `--mach-row-selected-marker-width` / `--mach-selection-fg` | `2px` / `#fff` | 选中行起始标记宽度与勾选前景色 |

### 焦点与滚动条

| 变量 | 默认 |
| --- | --- |
| `--mach-cell-focus-color` / `--mach-focus-width` | `#2563eb` / `1.5px` |
| `--mach-scrollbar-thumb` | `#c9d2dd` |

### 排版

| 变量 | 默认 |
| --- | --- |
| `--mach-font-family` | 系统栈含 PingFang/雅黑 |
| `--mach-font-size` / `--mach-font-size-sm` | `13px` / `12px` |
| `--mach-header-font-weight` | `650` |
| `--mach-cell-padding` | 按密度 6/9/12px |

### 形状 / 阴影 / 动效 / 层级

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `--mach-radius-sm` / `--mach-radius` / `--mach-radius-lg` | `4px` / `6px` / `8px` | 按钮 / 输入 / 弹层圆角 |
| `--mach-shadow-sm` / `--mach-shadow` | 见 CSS | 浮标 / 弹层阴影 |
| `--mach-transition` | `0.15s ease` | 行悬停、进度条、表头文字过渡（设 `0s` 关闭） |
| `--mach-z-overlay` / `--mach-z-loading` / `--mach-z-popup` / `--mach-z-menu` | `10` / `15` / `1000` / `1001` | 覆盖层/加载浮标/弹层/菜单——**客户页面 header 盖住弹层时覆写这里** |

## 密度

```ts
createGrid(host, { size: "compact" });   // 12px / 30px / 6px
createGrid(host, { size: "normal" });    // 13px / 36px / 9px（默认）
createGrid(host, { size: "large" });     // 14px / 44px / 12px
api.updateOptions({ size: "large" });    // 运行时切换
api.updateOptions({ rowHeight: 28, headerHeight: 36 });
```

自定义行高和表头高度使用 `rowHeight`、`headerHeight`。这两个配置也驱动虚拟滚动、固定列和合并单元格的定位，切换 `size` 时仍然优先。动态行高使用 `getRowHeight`。

## 客户定制三种深度

### 深度一：换变量（推荐，5 分钟）

```css
/* 客户品牌：绿色 + 圆角 + 表头品牌强调线 */
.mach-root.brand-grid {
  --mach-primary: #0a7d55;
  --mach-primary-weak: #0a7d5522;
  --mach-header-accent-color: var(--mach-primary);  /* 表头底边强调线 */
  --mach-radius: 8px;
}
```

```ts
createGrid(host, { className: "brand-grid", rowHeight: 32 });
```

Vue 使用 `grid-class-name`，React 使用 `gridClassName`，把定制类应用到表格内部根元素。覆盖规则放在基础样式之后，Vue 的 scoped 样式可以通过 `:deep(.mach-root.brand-grid)` 定位。深色模式可使用 `.mach-root.mach-theme-dark.brand-grid` 声明专用配色。全应用共用的 `theme` 和 `size` 可以在 [场景与配置](/guide/configuration) 中统一声明。

### 深度二：整套主题类（暗色已内置）

```css
/* 参照 .mach-theme-dark 的写法整表覆写 —— 适合多客户 SaaS 按租户下发 */
.tenant-orange { /* 覆盖全部变量 */ }
```

暗色使用唯一配置入口 `theme: "dark"`（内部会维护 `.mach-theme-dark` 结构类，含语义色/阴影/滚动条 color-scheme 适配；跟随 EP `html.dark` 的桥接见 [Element Plus 集成](/guide/element-plus)）。

### 深度三：结构类名精修（兜底）

任何细节都能通过类名锚点覆写（滚动条、分隔线、某列底色等）：

```css
.brand-grid .mach-row--selected .mach-cell { background: #0a7d5518; }
.brand-grid .mach-body-viewport--scroll::-webkit-scrollbar { width: 6px; }
```

## 表头与多级表头展示规则

- 一级表头使用 `--mach-header-bg` 和 `--mach-header-fg`，字重与底线分别由 `--mach-header-font-weight` 和 `--mach-header-accent-color` 控制。
- 多级分组行：`--mach-header-group-bg` 略深制造层次，文字居中，底边常规分隔线
- 排序激活列：表头文字变 `--mach-primary`（与指示图标同色）
- 筛选激活列：漏斗图标高亮，完整条件可在筛选面板查看
- 行悬停/选中/斑马纹：单元格背景继承行状态，过渡 `--mach-transition`

## 视觉开关

| 选项 | 效果 |
| --- | --- |
| `stripedRows` | 斑马纹 |
| `showCellBorders` | 纵向网格线（默认留白分区） |
| `suppressRowHoverHighlight` / `suppressHeaderFocus` | 关闭悬停 / 表头焦点环 |

## 内置单元格组件样式（预设渲染器配套）

| 类名 | 说明 |
| --- | --- |
| `.mach-tag`（`--success/--warning/--danger/--info/--neutral`） | 状态徽章：色点 + 胶囊底（`color-mix` 语义色 10% 透明底） |
| `.mach-progress`（`__track/__bar/__label`） | 进度条：圆角轨道 + 主色填充（宽度带过渡） |
| `.mach-link` | 链接样式单元格 |
| `.mach-actions` / `.mach-action-btn`（`--icon/--danger`） | 操作按钮组：图标按钮 24px，danger 悬停变红 |

## 结构类名速查

| 类名 | 元素 |
| --- | --- |
| `.mach-root` / `.mach-header` / `.mach-body` | 根 / 表头区 / 表体区 |
| `.mach-header-cell`（`--leaf/--group/--sorted/--dragging`） | 表头单元格 |
| `.mach-row`（`--selected/--hover/--odd`） / `.mach-cell`（`--num/--focus/--range/--wrap…`） | 行 / 单元格 |
| `.mach-pinned-rows--top/--bottom` / `.mach-footer` / `.mach-statusbar` | 固定行 / 合计行 / 状态栏 |
| `.mach-overlay` / `.mach-infinite-loading` | 覆盖层 |
| `.mach-filter-panel` / `.mach-context-menu` / `.mach-column-panel` | 弹层 |
| `.mach-fill-handle` / `.mach-row-drag-handle` / `.mach-detail-toggle` / `.mach-editor-input` | 手柄 / 编辑器 |

筛选、列设置、上下文菜单、操作菜单、抽屉、提示和列拖动预览会从所属 `.mach-root` 复制已解析的主题变量与 `color-scheme`。表头工具、下拉选项、行操作、右键菜单和单元格提示优先挂到所属的 `aria-modal="true"` 容器或已打开的原生 `<dialog>`，普通页使用 `document.body`。同页的表格可以各自使用主题，宿主无需为浮层重复声明变量。更新表格的 `theme` 时，打开的筛选等浮层同步换色，输入中的内容和焦点会保留。

## 数字对齐

数值和其他单元格默认居中，数字采用等宽数字样式 `font-variant-numeric: tabular-nums`。需调整单列时可声明 `align: "right"` 或使用 `type: "rightAligned"`，也可通过 `headerAlign` 单独设置表头。
