# 项目交接：dsh-knowledge-base-local

交接日期：2026-12-05
当前版本：**1.2.18**
仓库：`https://github.com/xrundaLab/dsh-knowledge-base-local`
本机安装：`~/.xruns-harness/default/profiles/desktop/node_modules/dsh-knowledge-base-local`

## 1. 结论

**本项目没有阻塞项，知识库插件可以封版交接。** 核心闭环已完成：文字资料入库、集合与会话范围、检索工具、引用字段、插件内更新、指南导入/评测、集合管理与院内手册。

项目边界：

- **本仓库 = 知识库插件（被调用方）**：入库、索引、集合、会话范围、`kb_*` 工具、引用元数据、HTTP API、MCP、面板、更新器。
- **`dsh-plugin`（MDT 插件）= 调用方**：MDT 工作流、HIS 取数、预览/PPT schema、临床口径。指南进 MDT PPT 的改造在那边做。
- 本插件**不感知** MDT、HIS、PPT，也不做临床判断。

衔接上下文见：[docs/mdt-integration-context.zh.md](mdt-integration-context.zh.md)。

## 2. 当前状态

| 项目 | 值 |
| --- | --- |
| 版本 | 1.2.18 |
| 最近提交 | `81ff028` 就地集合改名；`ac2e3b2` README 纯文字修正 |
| 安装状态 | 本机安装目录已更新到 1.2.18（需完全重启 DSH 加载） |
| 知识库根目录 | `/Users/liguang/Documents/xRunda/project/AI/github/DSH-Knowledge` |
| 设置文件 | `~/.xruns-harness/default/knowledge-base/settings.json` |
| 会话范围文件 | `~/.xruns-harness/default/knowledge-base/sessions.json` |
| 集合 | `default (52)` / `知伴健康 (1)` / `CSCO2026 (17)` |
| 回收站 | 已清空（0 条） |
| 检索实测 | 24 题：全局 hit@5 37.5%；病种标签 hit@1/hit@5 100% |

## 3. 已完成能力

- **Git 安装修复**：`exports`/`files` 直接指向源码，不再依赖被忽略的 `lib/`。
- **会话级集合范围**：输入框 chip 多选集合，按 SessionId 保存；`kb_search`/`kb_list` 默认限定，范围外集合显式指定会被拒绝；系统提示声明当前范围。
- **纯文字入库**：文字层 PDF、Word、Excel、PPT、文本；扫描件/图片版 PDF/图片明确拒绝；加密/损坏 PDF 保留附件并记录原因。
- **标题回退**：PDF 元数据标题是出版社/模板占位时，回退到文件名。
- **指南导入与评测**：`tools/import-guidelines.mjs` 按文件名生成标题和病种标签；`tools/eval-guidelines.mjs` + 24 题评测集。
- **集合管理**：文档页「管理集合」可删除（空集合直接删；非空先迁移）和就地改名（铅笔图标、Enter/✓ 保存、Esc/✕ 取消）；默认集合受保护。
- **插件内更新**：自动检测发布清单；输入框 pill / 设置概览 / 插件详情页三处入口；下载、校验、原子替换、备份；重启生效。
- **院内手册**：`docs/hospital-kb-update-manual.zh.md`。
- **MCP / 加密 / RBAC / 面板 / CLI**：沿用旧能力，未改动协议。

## 4. 关键文件

| 文件 | 职责 |
| --- | --- |
| `index.js` | Host 入口：store、scopes、updater、工具注册、系统提示、`/kb-api` 挂载 |
| `client.js` | 客户端：设置面板、输入框集合 chip、插件详情页更新入口、集合管理 |
| `src/store.js` | Markdown 知识库、检索、集合增删改、回收站、加密/RBAC |
| `src/tools.js` | `kb_search`/`kb_read`/`kb_list`/`kb_add`/`kb_import`/`kb_manage`；会话范围包装 |
| `src/selection.js` | SessionId → 集合列表；改名跟随 |
| `src/api.js` | 同源 JSON API（docs/search/selection/collection/update 等） |
| `src/update.js` | 发布清单检查、ZIP 下载、校验、原子替换、备份 |
| `src/extract_binary.js` | PDF/Office 抽取、图片/扫描件识别、标题回退 |
| `tools/import-guidelines.mjs` | 指南目录导入（标题/标签由文件名生成） |
| `tools/eval-guidelines.mjs` | 文档级检索评测 |
| `docs/hospital-kb-update-manual.zh.md` | 院内更新操作手册 |

## 5. 对外契约（其他插件/调用方使用）

### 5.1 Agent 工具

**`kb_search`**

- 入参：`query`（必填）、`collection`、`tags`、`limit`、`mode`（hybrid/lexical/vector）。
- 出参：`query`、`mode`、`total`、`candidates`、`scannedDocs`、`warning`、`results[]`。
- `results[]` 字段：`docId`、`title`、`collection`、`tags`、`chunk`、`heading`、`snippet`、`score`、`semantic`、`lexical`、`path`、`lineStart`、`lineEnd`、`summary`。

**`kb_read`**

- 入参：`id` 或 `path`，可选 `chunk`、`offset`、`limit`。
- 出参：`id`、`title`、`collection`、`tags`、`path`、`content`、`offset`、`limit`、`totalLines`、`heading`、`lineStart`、`lineEnd`、`summary`。

**`kb_list`**

- 入参：`collection`、`tag`、`query`、`limit`、`offset`、`sort`。
- 出参：`total`、`docs[]`（`id`/`title`/`collection`/`tags`/`chunkCount`/`summary`/`path`/`updatedAt`）、`collections[]`。

### 5.2 会话范围

- 选择按 SessionId 保存；工具调用里的 `exec.agent?.id` 就是 SessionId。
- `kb_search` / `kb_list` 未显式给 `collection` 时自动使用范围；显式给范围外集合会报错。
- `kb_read` 按 id 读取不受范围限制。
- 系统提示会声明“本次会话知识库范围：…”。
- **没有 `kb_scope` 工具**：调用方如果要机器可读的范围，只能读 `/kb-api/selection?sessionId=`（客户端/HTTP），宿主侧目前没有这个工具；需要时再向本插件提需求。

### 5.3 引用

稳定字段：`docId`、`title`、`collection`、`heading`、`lineStart`、`lineEnd`、`path`。
指南名称/年份靠文件名与标签；本插件不做医学元数据识别。

### 5.4 集合与标签

- 推荐：一年度一集合（`CSCO2026`），每篇文档打病种标签（`指南, CSCO, 2026, 结直肠癌`）。
- 检索时带 `tags` 过滤；不带时跨病种噪声大（实测 hit@5 37.5% vs 100%）。
- 纯文字：扫描件/图片会被拒绝；表格会被压平，`Ⅰ/Ⅱ/Ⅲ` 推荐列不可靠，正文与 `[1A类]` 证据类别保留。

## 6. 已知限制与决策

- **无 OCR/多模态**：v1 明确不做；扫描件与图片拒绝。
- **不做通用表格解析**：需要推荐级别时用人工校对的 Markdown 表格。
- **检索是本地 BM25 + 哈希向量**：没有 embedding 服务；依赖标签、标题、查询扩展。
- **没有 `kb_scope` 工具**：见 5.2。
- **更新器只替换 `node_modules`，不改 `pnpm-lock.yaml`**：之后安装其他插件可能回退版本，更新提示会再次出现。
- **集合改名边界**：回收站里旧文档的 collection 不跟随改名；`settings.watch.collection` 不会自动改。
- **旧文档标题**：升级不会自动改已入库标题；需重新导入或新集合。

## 7. 运维与更新

- 年度指南更新：见 [hospital-kb-update-manual.zh.md](hospital-kb-update-manual.zh.md)。
- 插件更新：1.2.9+ 支持插件内更新；内网用 `settings.update.manifestUrl/tarballUrl` 或 `DSH_KB_UPDATE_MANIFEST/DSH_KB_UPDATE_TARBALL` 指向镜像。
- 首次升级到含更新器的版本仍需手动安装一次。

## 8. 测试与验收

```bash
npm test
# extract 11 / title 5 / selection 16 / rename 4 / update 5 / integration 18
# panel-api 11 / danger-ops 7 / host-mcp 9 / mcp 30

node tools/eval-guidelines.mjs "/path/to/CSCO" --limit 5 --json report.json
```

验收要点：17 篇指南标题为文件名、带病种标签、标签检索命中正确指南、无扫描件混入、无患者数据入库。

## 9. 可选的后续（非阻塞）

1. `kb_scope` 工具（供调用方机器可读地获取当前范围）。
2. 指南包监听目录（`<root>/guideline-inbox/<collection>/`）实现零接触更新。
3. 有 embedding 服务后切 `vectorMode: api`。
4. 重点病种的人工校对 Markdown 表格（推荐级别）。
5. 改名/回收站/RBAC 的边界测试补齐。

## 10. 相关文档

- [院内更新手册](hospital-kb-update-manual.zh.md)
- [MDT 衔接上下文](mdt-integration-context.zh.md)
- [给 dsh-plugin 的 Agent 任务书](agent-brief-for-dsh-plugin.zh.md)
- [院内 11.11 部署计划](deployment-plan-11.11.zh.md)
- [README](../README.zh.md)
- [CHANGELOG](../CHANGELOG.zh.md)
