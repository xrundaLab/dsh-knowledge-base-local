# 更新日志

**dsh-knowledge-base-local** 的所有重要变更都记录在此。
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

简体中文 | [English](CHANGELOG.md)

## [1.2.24](https://github.com/xrundaLab/dsh-knowledge-base-local/releases/tag/1.2.24) - 2026-12-08

### 修复
- PDF 抽取器递归解析 `/XObject /Form` 内容流，并在 `FlateDecode` 流被截断时用 `Z_SYNC_FLUSH` 恢复；NCCN 中文版等原先只抽到封面/水印的 PDF 现在可抽取约 100% 正文。
- 本地 TF-IDF 向量化跳过非有限权重，并修正 `df` 查找对原型链的回退；含 `constructor` 等词的文档不再产生 NaN 向量、污染检索。
- `extractPdf` 新增逐页 `pageEntries`，清洗流水线可以按页处理。

### 新增
- `tools/`：语料清洗、macOS Vision OCR（`tools/ocr-vision.swift`）、表格线检测与 img2table 混合提取、清单导入、表格集构建。
- `docs/guideline-cleaning-plan.zh.md`：院内指南语料清洗方案（抽取、清洗、OCR、表格、验收）。

## [1.2.23](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.23) - 2026-12-06

### 新增
- **Web 网关共享配置。** `loadSettings` 现在先读部署级文件：`DSH_KB_CONFIG`（若设置）、Windows 的 `%ProgramData%/dsh/knowledge-base/settings.json`、POSIX 的 `/etc/dsh/knowledge-base/settings.json`；每用户 `<DSH_HOME>/knowledge-base/settings.json` 仍然覆盖它，会话范围仍按用户保存。这样一个 DSH Web 网关可以让所有用户共用同一个知识库根目录，不用给每个用户单独种 settings。

## [1.2.22](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.22) - 2026-12-06

### 变更
- 移除输入框工具栏的 `↑ vX.Y.Z` 更新胶囊。更新入口保留在**设置 → 概览**和**插件详情页**（徽标/右上角按钮/版本更新区块）；输入框只保留知识库范围 chip。

## [1.2.21](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.21) - 2026-12-06

### 移除
- 删除 `tools/simulate-pdf-failure.mjs`。它只是本地诊断辅助，不是运行时功能。PDF 解析器的根因工作（NCCN 的对象流/间接 `/Length`）因缺真实样本暂缓；失败处理、`tools/pdf-debug.mjs` 和回归测试保留。

## [1.2.20](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.20) - 2026-12-06

### 修复
- 内容流失败、只剩封面的 PDF 现在**在导入时直接拒绝**：`store.add` 抛错，`kb_import` 返回 `failed: 1` / `imported: 0`，不创建文档。之前会留下一个“附件 + 占位”的文档，仍被计为导入成功。

### 新增
- `tools/simulate-pdf-failure.mjs`：本地生成覆盖 `/Contents` 数组、单流损坏、引用指向数组、间接 `/Length`、封面+全失败等场景的合成 PDF，并打印 `pdf-debug` 与 `kb.mjs import` 指令。

## [1.2.19](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.19) - 2026-12-06

### 修复
- PDF 内容流处理：`/Contents` 数组按顺序用换行拼接，避免相邻流把 token 粘在一起；每个流解码失败都会计数并带页码/对象号 warning；只有封面、正文流全部失败的 PDF 现在返回抽取失败，`store.add` 标记 `extract.failed`，不再把封面当正文入库。

### 新增
- `tools/pdf-debug.mjs`：逐页打印 `/Contents` 类型、流对象/滤镜/长度/起点、前 8 字节、解码状态和每页字符数；支持 `--json`/`--max-pages`。默认不打印正文（加 `--text` 才会包含）。

## [1.2.18](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.18) - 2026-12-05

### 变更
- 改名改为**就地编辑**：集合名旁的铅笔按钮把名称本身变成带下划线的输入框（自动聚焦、全选）；Enter 或 ✓ 保存，Esc 或 ✕ 取消。原来的「新名称」表单已移除。

## [1.2.17](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.17) - 2026-12-05

### 新增
- **集合改名**（同一个「管理集合」对话框）。`store.renameCollection`（同时暴露为 `kb_manage { action: "rename_collection", collection, renameTo }` 和 `POST /kb-api/collection { rename: true, from, to }`）会同步清单、每篇文档的元数据与 frontmatter、RBAC 授权以及已保存的会话范围。文档 id 不变；默认集合不可改名。

## [1.2.16](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.16) - 2026-12-05

### 新增
- **管理集合**（文档页）：列出所有集合及文档数；空集合可直接删除；非空集合先选择迁移目标，文档迁移后再删除。默认集合受保护。删除集合不会删除文档，迁移后的文档保留原 id；院内更新手册同步补充了操作流程。

## [1.2.15](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.15) - 2026-12-05

### 文档
- `docs/hospital-kb-update-manual.zh.md`：院内知识库更新手册——角色分工、年度指南更新、导入/评测命令、分发方式、回滚、插件更新、验收清单，以及后续 Agent 必须遵守的约束。`docs/` 目录随包发布，安装后的 Agent 也能读取。

## [1.2.14](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.14) - 2026-12-05

### 新增
- `tools/import-guidelines.mjs`：按文件名自动生成标题和标签，把整个指南 PDF 目录导入当前知识库（`2026版CSCO结直肠癌诊疗指南.pdf` → 标题 + `指南, CSCO, 2026, 结直肠癌`）。支持 `--dry-run`、`--home`、`--root`、`--no-copy` 和 JSON 报告；遇到已有文档会提示去重、不会改写旧标题。
- `tools/guideline-name.mjs`：导入脚本和检索评测共用的文件名解析器。

## [1.2.13](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.13) - 2026-12-05

### 修复
- 文档抽取出的标题是出版社/模板占位（例如所有 CSCO 指南的 `中国临床肿瘤学会（CSCO）`）时，现在回退到文件名。引用和检索结果重新能区分具体指南。

### 新增
- 指南集合规范：一病种一集合，或每篇文档带病种标签；`kb_search` 可据 `tags` 过滤。
- `tools/eval-guidelines.mjs` 与 24 题评测集，按文档级 hit@1/hit@5 评估。17 本 CSCO 2026 语料实测：全局 hit@5 37.5%，带病种标签 hit@1/hit@5 100%。

### 说明
- 已入库文档不会自动改标题；请删除旧集合并重新导入（或导入到新集合）以应用标题回退。
- 指南表格仍会被文字层压平；推荐正文和 `[1A类]` 证据类别保留，`Ⅰ/Ⅱ/Ⅲ级推荐` 列不保留。需要显示推荐级别时，对关键表格做 Markdown 转换后入库。

## [1.2.12](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.12) - 2026-12-05

### 说明
- 维护版本，用于完整演练插件内更新链路（有待更新版本时详情页的徽标、右上角主按钮和「版本更新」区块）。无功能变更。

## [1.2.11](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.11) - 2026-12-05

### 新增
- 更新入口搬到**插件详情页**，也就是版本号所在的位置：标题旁显示 `可更新 vX.Y.Z` 徽标，页面右上角开关/卸载之前出现主按钮，来源信息的「当前版本」下方新增「版本更新」区块（含当前/最新版本）。三处共用同一份状态缓存，点击后都是同一套确认 → 下载 → 替换流程。

## [1.2.10](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.10) - 2026-12-05

### 变更
- 输入框的更新检查每 15 分钟刷新一次：DSH 保持打开时发布的版本也会出现 `↑ vX.Y.Z` 提示，无需重启；设置 → 概览的「检查更新」按钮仍可立即触发。
- 面板构建标记同步提升，更新后无需等下一次页面加载即可确认版本。

## [1.2.9](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.9) - 2026-12-05

### 新增
- **插件内更新。** Host 启动后不久检查一次发布清单，之后按 `update.checkIntervalHours`（默认 6 小时）检查，并通过 `GET /kb-api/update` 返回结果。有新版本时，输入框范围 chip 旁会出现 `↑ vX.Y.Z` 提示，设置 → 概览也有对应行。`POST /kb-api/update` 会下载发布 ZIP、校验包名与版本、按 `files` 过滤，然后原子替换已安装的插件目录并保留备份。**不需要卸载重装；重启 DSH 加载新的 Host 代码即可。**
- 更新源可通过 `settings.update.manifestUrl` / `tarballUrl` 或 `DSH_KB_UPDATE_MANIFEST` / `DSH_KB_UPDATE_TARBALL` 指向内网镜像；默认指向本仓库。

### 说明
- 不含更新器的旧版本无法自我更新：首次安装到 1.2.9 仍需走一次原有的 Git 安装流程；从 1.2.9 起才能用插件内更新。

## [1.2.8](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.8) - 2026-12-05

### 新增
- **按会话限定知识库范围。** DSH 输入框工具栏（`conversation.input.left`，权限控制与模型选择器之间）新增紧凑的多选器，可为当前会话选择一个或多个集合。选择按 SessionId 保存在 `<DSH_HOME>/knowledge-base/sessions.json`，并通过 `GET/POST /kb-api/selection` 读写。
- `kb_search` / `kb_list` 在模型未指定集合时自动使用本会话范围；显式指定的集合若不在范围内会被拒绝；系统提示会声明当前轮次的范围。

### 变更
- **纯文字入库。** 本构建拒绝图片文件以及没有文字层的 PDF（扫描件、图片版导出），并给出可操作的提示，不再写入附件占位正文。OCR 仍不在范围内。导入面板会说明支持的格式，文件选择器也会按此过滤。

## [1.2.7](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.7) - 2026-12-05

### 修复
- 从 Git 安装（`pnpm add github:xrundaLab/dsh-knowledge-base-local` 或 DSH 插件管理器）后不再因找不到 `.../lib/index.js` 而激活失败。现在直接以源码作为发布内容：`exports`、`bin`、`files` 指向仓库中真实提交的文件，而不再依赖被 `.gitignore` 忽略、Git 安装时根本不存在的 `lib/` 构建产物。

### 移除
- `lib/` 构建步骤（`scripts/build.js`、`prepare`、`prepublishOnly`）。不再需要，安装也不再依赖被放行的构建脚本。

## [1.2.6](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.6) - 2026-10-26

### 修复
- 面板拖拽区改为在 capture 阶段接管文件拖拽（元素上的原生监听、`dropEffect = 'copy'`、阻止冒泡），外壳的 document 级处理器不再能改写投放效果或抢走文件。

### 文档
- 桌面端对整个窗口拒收外部文件拖放：光标保持"禁止"且 `drop` 事件不会到达页面，因此即便插件已在 capture 阶段接管，拖拽上传仍无法工作。已写入「已知限制」，并给出三条替代路径：**「浏览…」**按钮、`<root>/inbox/` 目录、以及 `node kb.mjs import <目录>`。

### 变更
- 面板底部构建标记显示为 `dsh-knowledge-base-local · v1.2.6 · 2026-10-26`。

## [1.2.5](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.5) - 2026-10-18

### 修复
- 修复了一些设置界面中的视觉提示。
  
## [1.2.4](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.4) - 2026-10-18

### 变更
- 新增 Node.js 构建脚本（`scripts/build.js`），将所有分发文件复制到 `lib/`。
- 更新 package.json 的 `exports`、`bin`、`files` 字段，指向 `lib/` 输出。
- `.gitignore` 增加 `lib/` 排除规则（生成产物）。

## [1.2.3](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.3) - 2026-10-18

### 修复
- PDF 解析器正确提取 ObjStm 压缩对象中的内容（PDF 1.5+，索引偏移与空白处理修正）。
- Embedding API 调用添加指数退避重试（最多 3 次，支持 `Retry-After` 响应头），处理 HTTP 429/5xx。

### 变更
- `embedding.batchSize` 默认值从 32 调整为 10，兼容 DashScope API 网关限制（上限 20）。

## [1.2.2] - 2026-10-18

### 修复
- DashScope 原生 embedding API：请求格式改为 `input.texts`（非 `input.contents`），端点路径改为 `/api/v1/services/embeddings/text-embedding/text-embedding`。
- Embedding 格式检测逻辑改进：端点在 `/api/v1` 下或模型名包含 `text-embedding` 时按 DashScope 处理；OpenAI 兼容端点保留 `{"input": [...]}` 格式。
- `bin` 字段重写为 npm 接受格式（`kb.mjs`），防止发布时被自动移除。

## [1.2.1] - 2026-10-18

### 修复
- DashScope embedding 首次实现（请求/响应格式）。由 1.2.2 取代，修正字段名和端点路径。

## [1.2.0] - 2026-10-17

### 新增
- 批量删除（`bulkRemove`）、清空回收站（`emptyTrash`）、一键清空（`wipe`）操作，按权限分级控制：批量操作需 delete 权限 + 集合范围 + 所属关系；一键清空需 security（owner）角色 + 输入确认词 `WIPE`。库锁定态全部拒绝。
- 面板"文档"页新增危险操作区，对应 `kb_manage` action、`/kb-api` 路由、`kb.mjs` 命令。
- `dsh-kb` CLI 二进制文件和 `prepublishOnly` 测试钩子。
- 中英双语文档（`README.md` / `README.zh.md`）、`SECURITY.md` / `SECURITY.zh.md`、`CONTRIBUTING.md` / `CONTRIBUTING.zh.md`、本更新日志、`LICENSE`、`.gitignore`。

### 变更
- 包名改为 `dsh-knowledge-base-local`（原私有 `@local/dsh-knowledge-base`）；插件 id、loader id、i18n 命名空间同步更新。
- 面板 UI 重写为扁平主题令牌驱动表单（分段控件、发丝分隔行、层级表面），遵循壳调色板；无字面颜色。
- 语言跟踪改为跟随壳当前 locale（`LocaleSnapshot.active`）而非浏览器语言；切换语言时面板重新渲染。
- 文档和示例不再引用私有绝对路径；配置路径以可移植的 `~/.dsh/...` 表述。

## [1.1.0] - 2026-10-17

### 新增
- PDF / Office 正文抽取（`.pdf`、`.docx`、`.xlsx`、`.pptx`），零依赖；保留原始附件并记录抽取状态。
- 面向外部客户端的 MCP 服务（stdio 和 Streamable HTTP）；工具与 Agent 侧实现一致，按令牌驱动 RBAC。
- 静态加密（逐篇 AES-256-GCM；scrypt 包裹数据密钥）和基于角色的多用户访问（`owner/admin/editor/reader`），含集合授权和 API 令牌。两项功能默认关闭。
- 面板的浏览器上传和目录导入路由。

## [1.0.0]

### 新增
- Markdown 为源的本地库、六件 Agent 工具、独立 CLI、Web 设置面板、BM25 + 向量混合检索、三档向量模式、集合、标签、回收站、版本、inbox 监听和 URL 导入。
