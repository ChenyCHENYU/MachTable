# Contributing to MachTable

感谢你帮助 MachTable 变得更可靠。提交前请先搜索已有 Issue；较大的 API 或架构变化建议先创建讨论，避免实现方向与项目边界冲突。

MachTable 从 `0.9.1` 起采用需作者书面授权的 source-available 许可证。提交贡献不代表贡献者获得项目使用权；贡献授权条款见根目录 [`LICENSE`](./LICENSE) 第 5 节。提交 PR 即表示你确认有权提交相关内容并接受该贡献条款。

## 开发环境

- Node.js `>= 22.22.2`
- pnpm `11.8.0`

```bash
pnpm install
pnpm quality:quick
pnpm verify
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
```

在 macOS 上，若 WebKit 连续创建上下文后卡在 `page.goto`，可用空白页检查是否也会复现。本项目在 Playwright 1.62.1 的一次本机验证中，第 64 个上下文的空白页导航超时。遇到相同现象时，可分两次运行完整的 WebKit 用例，每批使用独立浏览器进程。

```bash
pnpm exec playwright test --project=webkit --shard=1/2
pnpm exec playwright test --project=webkit --shard=2/2
```

## 架构约束

- Core 保持零运行时依赖。
- 新 GridOptions 必须登记到 `GRID_OPTION_META`，保证 Core、Vue、React 同步。
- 状态型能力使用带 `destroy` 的 Service；纯算法放入 `lib/` 或独立状态模型。
- 可选业务能力优先实现为 `GridFeature`，不要通过继承修改 `GridCore`。
- DOM、全局监听器、定时器、框架 root 和异步请求必须有清理路径。
- 用户输入不得直接写入 `innerHTML`；安全默认值不能为了兼容而静默放宽。

详细设计见 [`docs/advanced/architecture.md`](./docs/advanced/architecture.md)，复杂度、类型检查和分层反馈规则见 [`docs/advanced/quality-gates.md`](./docs/advanced/quality-gates.md)。

## 测试要求

- 修复缺陷必须先补能复现问题的回归测试。
- 纯逻辑优先单元测试；DOM 生命周期使用 jsdom；框架行为放在对应适配器测试。
- 影响真实集成、焦点或浏览器兼容性的变化应更新 Playwright 用例。
- 不允许通过降低覆盖率阈值、扩大体积预算或增加盲目重试掩盖回归。

## 提交与变更记录

提交信息必须使用 `type(scope): subject` 格式的 Conventional Commits，例如：

```text
fix(core): clean row drag listeners after pointer up
feat(vue): expose reactive grid lifecycle composable
docs(guide): add enterprise integration guide
```

允许的常用 `type` 包括 `feat`、`fix`、`refactor`、`perf`、`test`、`docs`、`build`、`ci`、`chore` 和 `revert`。`scope` 必填，应使用明确的包或领域，例如 `core`、`vue`、`react`、`docs`、`license`、`release`；主题使用祈使语气，避免“update files”一类无信息描述。可运行 `pnpm commit` 交互生成提交信息。

影响发布包的变更需要 Changeset：

```bash
pnpm changeset
```

Core、Vue、React、XLSX 四个发布包采用 fixed 版本联动。`0.x` 阶段破坏性变化使用 minor，并必须提供升级说明。

生成发布版本使用 `pnpm version:packages`。它先执行 Changesets，再核对四包一致并同步私有根包版本；不要仅运行 `changeset version` 后遗漏根版本。正式发布前仍须更新当前版本说明、执行 `pnpm verify`、浏览器回归和隔离 tarball 消费检查。该命令只准备版本，不执行 npm 发布。

## Pull Request 清单

- [ ] 改动范围单一且说明了原因
- [ ] 新行为有测试
- [ ] `pnpm verify` 通过
- [ ] 必要时 `pnpm test:e2e` 通过
- [ ] 公共 API、文档、示例和 Changeset 已同步
- [ ] 未提交 token、凭证、内部地址或业务数据
- [ ] 提交信息符合 `type(scope): subject`
- [ ] 已确认贡献内容来源合法并接受 LICENSE 第 5 节贡献授权
