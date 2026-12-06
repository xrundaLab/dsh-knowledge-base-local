# 医院知识库更新手册（DSH 知识库插件）

适用对象：
- **知识库管理员**（信息科 / 临床药师 / 科室秘书）：负责导入、更新、验收、分发。
- **医生**：只在 DSH 输入框的知识库 chip 里选择集合，不负责导入文件。
- **后续 Agent**：按本手册的命令和约束操作，不要临场发挥。

> 本手册只涉及 `dsh-knowledge-base-local` 这个知识库插件。MDT 工作流、PPT 生成在 `dsh-mdt` 项目里，二者边界不要混。

## 0. Agent 快速参考

| 项目 | 值 |
| --- | --- |
| 插件仓库 | `https://github.com/xrundaLab/dsh-knowledge-base-local` |
| 知识库插件版本要求 | ≥ 1.2.14（含导入脚本、标题回退、更新器） |
| DSH_HOME（本机） | `~/.xruns-harness/default` |
| 设置文件 | `~/.xruns-harness/default/knowledge-base/settings.json` |
| 知识库根目录 | 以 `settings.json` 的 `rootDir` 为准（当前：`/Users/liguang/Documents/xRunda/project/AI/github/DSH-Knowledge`） |
| 会话范围文件 | `~/.xruns-harness/default/knowledge-base/sessions.json` |
| 导入脚本 | `tools/import-guidelines.mjs` |
| 检索评测 | `tools/eval-guidelines.mjs` + `tools/guideline-questions.json` |
| 集合命名 | `CSCO<年份>`，如 `CSCO2026` |
| 标签规范 | `指南, CSCO, <年份>, <病种>` |
| 只支持文字层 PDF | 扫描件 / 图片版 PDF 会被拒绝；OCR 不在范围内 |
| 患者数据 | **禁止**写入知识库；患者数据只走 MDT/HIS 链路 |

**Agent 必须遵守：**

1. 任何导入先跑 `--dry-run`，确认文件数、标题、标签、抽取状态。
2. 更新指南时导入**新集合**（如 `CSCO2027`），不要覆盖旧集合；旧集合验收后再删。
3. 删除集合前先 `store.list` 列出文档并备份；删除是移入回收站，可恢复。
4. 绝不把患者姓名、住院号、检查结果等 HIS 数据写入知识库。
5. 不修改 `settings.json` 的 `rootDir`，除非用户明确要求。
6. 表格推荐级别（Ⅰ/Ⅱ/Ⅲ）不要从压平的文本里猜；只引用正文、证据类别 `[1A类]` 和出处。

## 1. 知识库结构

- 文档以 Markdown 存储：`<root>/docs/<id>.md`
- 清单：`<root>/kb.json`（集合、文档元数据、标签）
- 索引：`<root>/index/`
- 附件：`<root>/files/<id>/`
- 回收站：`<root>/trash/`
- 配置：`<DSH_HOME>/knowledge-base/settings.json`
- 会话集合范围：`<DSH_HOME>/knowledge-base/sessions.json`

## 2. 集合管理

- DSH → 知识库 → **文档** → **管理集合**：可以查看所有集合和文档数，并删除集合。
- 空集合：直接删除。
- 非空集合：先在对话框里选择**迁移目标**，文档会移到目标集合后再删除；不会丢文档。
- **改名**：非默认集合点名称旁的铅笔图标，名称就地变成可编辑输入框（自动聚焦、下划线提示）；Enter 保存、Esc 取消，也可以点 ✓ / ✕。文档元数据、frontmatter、会话范围和 RBAC 授权都会跟随新名称；文档 id 不变。
- **默认集合（default）不可删除、不可改名**。
- 删除后的文档在回收站，可恢复；确认无误后再清空回收站。

## 3. 指南入库规范

### 2.1 文件名

文件名承担标题和标签来源：

```
2026版CSCO结直肠癌诊疗指南.pdf
2026版CSCO胃癌诊疗指南.pdf
2026版CSCO免疫检查点抑制剂临床应用指南.pdf
```

导入脚本会生成：

- 标题：`2026版CSCO结直肠癌诊疗指南`
- 标签：`指南, CSCO, 2026, 结直肠癌`

### 2.2 集合

- 推荐：**一个年度一个集合**，如 `CSCO2026`、`CSCO2027`。
- 同一集合内用病种标签区分。
- 不要把所有年份混在一个集合里；版本无法区分，引用也会混乱。

### 2.3 检索

- 已知病种时带标签：`kb_search { "query": "...", "tags": "结直肠癌" }`。
- 实测：17 本混在一个集合、不带标签时 hit@5 仅 37.5%；带病种标签 hit@1/hit@5 100%。
- 集合范围（输入框 chip）决定“能检索哪些集合”，标签决定“集合内只检索哪个病种”。

## 4. 前置条件

1. DSH 已安装知识库插件，版本 ≥ 1.2.14。
2. `settings.json` 的 `rootDir` 已配置，且当前未加密锁定（锁定需先在 面板 → 安全 解锁，或设置 `DSH_KB_PASSPHRASE`）。
3. 指南是**文字层 PDF**：能选中、复制正文。扫描件会被拒绝。
4. 运行导入脚本的机器有 **Node.js 22+**。桌面端 DSH 内置的是 Electron 运行时，不保证 `node` 在 PATH；没有 Node 时，请在一台管理员机器上导入，再分发知识库目录（见第 7 节）。

### 4.1 首次院内部署（一次性）

> 11.11 是 **DSH Web 网关**（模板 `/home/dsh/.dsh/profiles/web`、每用户 DSH_HOME、guard 白名单），不是桌面 profile。完整步骤见 [11.11 部署计划](deployment-plan-11.11.zh.md)；本节是通用桌面/单机流程。Web 网关用共享配置 `/etc/dsh/knowledge-base/settings.json`（1.2.23 起支持），不要逐用户写 `knowledge-base/settings.json`。

**插件和数据是两件事**，安装入口不同，但可以一起准备、一起拷进内网：

| 部分 | 是什么 | 怎么装 |
| --- | --- | --- |
| 插件 | profile 的 `node_modules/dsh-knowledge-base-local` 包 | DSH 插件页 → 添加插件 → 选 `.tgz` 绝对路径，或内部 Git 地址 |
| 数据 | 知识库根目录（`docs/`、`index/`、`files/`、`kb.json`） | 复制目录 + 在 `settings.json` 里把 `rootDir` 指过去 |
| 设置 | `<DSH_HOME>/knowledge-base/settings.json` | 按机器改 `rootDir`；加密/embedding 凭据按院内配置 |
| 会话范围 | `<DSH_HOME>/knowledge-base/sessions.json` | **不要跨机器复制**，每用户各自保存 |

推荐流程：

**A. 管理员机器（可联网、有 Node 22+）**

1. 在插件仓库打包含 docs/tools 的包：
   ```bash
   cd <知识库插件仓库>
   npm pack
   # 生成 dsh-knowledge-base-local-<version>.tgz
   ```
2. 准备知识库根目录（二选一）：
   - **直接复制已解析好的目录**（最快）：把现有 `DSH-Knowledge` 拷到内网；注意里面可能有 `default`/测试集合，按需清理。
   - **重新导入干净语料**（推荐）：建一个空目录作为根，运行
     ```bash
     DSH_HOME=~/.xruns-harness/default node tools/import-guidelines.mjs \
       "/路径/CSCO指南" --collection CSCO2026
     ```
     只把 `CSCO2026`（17 篇，带病种标签）带进院内。
3. 准备 `settings.json` 模板：把 `rootDir` 改成院内固定路径（如 `D:\DSH-Knowledge` 或 `/opt/dsh-kb`），确认 `security`/`embedding` 配置。
4. 把 `.tgz` + 知识库根目录 + `settings.json` 模板一起拷进内网。

**B. 院内机器**

1. 安装 DSH 桌面版（院内允许的版本）。
2. 插件页 → 添加插件 → 填 `.tgz` 的绝对路径（或内部 Git 地址）→ 安装 → 启用。
3. 把知识库根目录复制到固定路径（不要放在临时目录/用户下载目录）。
4. 编辑 `%USERPROFILE%\.xruns-harness\default\knowledge-base\settings.json`（macOS：`~/.xruns-harness/default/knowledge-base/settings.json`），把 `rootDir` 指向第 3 步目录。
5. 启动 DSH → 设置 → 知识库 → 概览：确认 `CSCO2026` 17 篇；输入框 chip 选 `CSCO2026`。
6. 如果插件版本和索引版本不一致，运行：
   ```bash
   node kb.mjs --root "D:\DSH-Knowledge" reindex
   # 或：node kb.mjs --root "D:\DSH-Knowledge" scan
   ```
7. 按第 11 节验收：标签检索、引用行号、无扫描件、无患者数据。

**不要复制：**

- 开发者 profile 的整个 `node_modules`（用插件安装器，不要手工拷包）；
- `sessions.json`（每用户会话选择，跨机器复制会串范围）；
- `settings.json` 里的机器路径/密钥（按机器改）；
- 未处理加密密钥时的知识库根目录（当前语料未加密；若启用加密，需连 key ring 一起迁移并保管口令）。

**多台医生机器：**

- 每台本地复制同一 `.tgz` + 知识库根目录镜像（推荐，性能好、离线可用）；
- 共享只读根目录（先关写入 `tools.allowWrite=false`，实测网络盘性能；不先推荐）；
- 插件更新用内网镜像或新的 `.tgz`（见第 8 节）。

## 5. 年度更新步骤（管理员）

### 5.1 备份

```bash
# 先退出 DSH，避免清单/索引写入中途被复制
cp -R "/Users/liguang/Documents/xRunda/project/AI/github/DSH-Knowledge" "/备份/DSH-Knowledge-$(date +%Y%m%d)"
cp "/Users/liguang/.xruns-harness/default/knowledge-base/settings.json" "/备份/settings-$(date +%Y%m%d).json"
```

Windows 用资源管理器复制整个知识库目录和 `%USERPROFILE%\.xruns-harness\default\knowledge-base\settings.json`。

### 5.2 预检（dry-run）

```bash
cd <知识库插件仓库>
DSH_HOME=~/.xruns-harness/default node tools/import-guidelines.mjs \
  "/内网共享/CDSS/指南包/CSCO2027" \
  --collection CSCO2027 --dry-run
```

检查：

- 文件数是否等于预期（如 17）；
- 每篇标题是否等于文件名；
- 标签是否包含年份和病种；
- 抽取状态是否 `ok`、页数/字数是否正常。

### 5.3 检索评测（可选但建议）

```bash
DSH_HOME=~/.xruns-harness/default node tools/eval-guidelines.mjs \
  "/内网共享/CDSS/指南包/CSCO2027" --limit 5 --json /tmp/csco2027-eval.json
```

期望：带病种标签的 hit@5 接近 100%。如果明显偏低，先检查文件名/标签，不要直接上线。

### 5.4 正式导入

```bash
DSH_HOME=~/.xruns-harness/default node tools/import-guidelines.mjs \
  "/内网共享/CDSS/指南包/CSCO2027" \
  --collection CSCO2027
```

- 默认保留原 PDF 附件；不需要时加 `--no-copy`。
- 如果提示 `已存在`，说明你导入到了旧集合；换一个新集合名，已存在文档不会改写标题/标签。

### 5.5 验收

1. DSH → 设置 → 知识库 → 文档：集合 `CSCO2027` 应有预期篇数，标题为文件名。
2. 输入框 chip 选择 `CSCO2027`。
3. 搜索一个已知病种问题，确认命中正确指南、引用带 docId/行号。
4. 检查没有扫描件/图片混入（导入会拒绝，失败列表应清晰）。
5. 确认没有患者数据进入知识库。

### 5.6 通知医生切换

医生侧只需要：打开 DSH → 输入框「知识库」chip → 勾选 `CSCO2027`（按会话保存）。旧会话仍使用旧集合，新会话需重新选。

### 5.7 旧集合退役

新集合验收并稳定使用一个过渡期后：

1. 在 DSH 面板 → 文档 → **管理集合** 里删除旧集合；非空时先选迁移目标（通常迁到新年度集合或 `default`）。
2. 或由管理员脚本 `store.bulkRemove({ collection: 'CSCO2026' })`，再 `store.deleteCollection('CSCO2026')`。
3. 回收站保留一段时间，确认无问题后再清空。

> 已入库文档的标题不会因为升级插件而自动更新；需要重新导入到新集合，或先删旧文档再导入。

## 6. 数据与合规

- **患者数据绝不入库**：HIS 数据只经 MDT 工具进入会话，不写入知识库。
- 指南 PDF 作为附件保留时，注意版权：院内使用，不对外分发。
- 静态加密开启时，导入前必须解锁；否则导入会报 `locked`。
- 元数据默认明文（标题、标签、文件名）；如需隐藏，开启元数据加密（面板 → 安全）。

## 7. 分发到医生机器

DSH 是桌面端，知识库默认在本地。按规模选：

### 6.1 小规模：共享目录 + 一键导入

每台医生机器上保留插件仓库（或只保留 `tools/` 与 `src/`），由 IT 远程执行：

```bash
DSH_HOME=~/.xruns-harness/default node tools/import-guidelines.mjs \
  "\\内网共享\CDSS\指南包\CSCO2027" --collection CSCO2027
```

17 份 PDF 通常几十秒。需要机器上有 Node 22+。

### 6.2 中大规模：统一镜像 / 登录同步（推荐）

1. 在管理员机器导入并验收知识库根目录；
2. 把整个根目录（`docs/`、`index/`、`files/`、`kb.json` 等）同步到医生机器：
   - 登录脚本 `rsync` / 内网网盘 / 软件分发；
   - 或制作统一的 DSH 安装镜像，内置知识库。
3. 医生端不需要运行导入脚本。

同步前退出 DSH，避免写冲突。

### 6.3 集中只读共享（需验证）

所有医生把 `rootDir` 指向同一个内网只读目录，管理员只维护一份。

必须：

- 设置 `tools.allowWrite=false`，医生端不写；
- 实测网络盘上的读取性能和索引加载；
- 避免多个 DSH 同时写同一根目录。

没有验证前不要直接上生产。

## 8. 插件版本更新

知识库内容更新与插件更新是两件事。

- **1.2.9+** 支持插件内更新：插件详情页/设置概览会显示 `↑ vX.Y.Z`，点击确认后下载替换，**重启 DSH** 生效。
- **内网离线**：把更新源指向院内镜像：
  - `settings.json` 的 `update.manifestUrl` / `update.tarballUrl`；
  - 或环境变量 `DSH_KB_UPDATE_MANIFEST` / `DSH_KB_UPDATE_TARBALL`。
- **没有镜像**：分发新的 `.tgz` 或 Git 包，手动安装；首次升级到含更新器的版本仍需手动安装一次。
- 更新器只替换 `node_modules`，不改 `pnpm-lock.yaml`；之后若安装其他插件触发 pnpm 重装，可能回退版本，更新提示会再次出现。

## 9. 回滚

1. 文档删除是软删除：面板回收站可恢复。
2. 集合删除后，恢复文档时会重建集合（按原集合名）。
3. 大规模回滚：退出 DSH，用第 5.1 步的备份覆盖知识库根目录和 `settings.json`。
4. 不要用 `git checkout` 覆盖知识库数据目录。

## 10. 常见问题

| 现象 | 处理 |
| --- | --- |
| 所有文档标题都是“中国临床肿瘤学会（CSCO）” | 插件 < 1.2.13；升级后重新导入到新集合 |
| 导入提示全部“已存在” | 导入到了旧集合；换新集合名 |
| 扫描件导入失败 | 预期行为；提供文字版 PDF，或先转文字 |
| 检索结果跨病种 | 带 `tags` 过滤；一病种一集合更好 |
| 表格推荐级别缺失/错位 | 文本层压平；需要级别时做人工校对的 Markdown 表格 |
| `locked` | 先在面板解锁，或设置 `DSH_KB_PASSPHRASE` |
| 找不到 `node` | 在管理员机器导入后分发根目录，或安装 Node 22+ |
| 更新提示不出现 | 检查 `update` 配置/镜像；手动点“检查更新”；重启 DSH |
| 更新后标题/标签没变 | 旧文档不会被改写；重新导入到新集合 |

## 11. 验收指标（2026 年 CSCO 实测）

- 17 份 PDF 全部文字层，抽取成功；单份 0.1–0.5 秒。
- 24 题文档级检索：全局 hit@5 **37.5%**；病种标签 hit@1/hit@5 **100%**。
- 标题回退后，引用可区分具体指南。
- 已知限制：表格压平，`Ⅰ/Ⅱ/Ⅲ级推荐` 列不可靠；正文和 `[1A类]` 证据类别可用。

## 12. 变更记录

- 2026-12-05：首版。基于 17 份 2026 CSCO 指南实测、1.2.14 导入脚本和标题回退；集合统一为 `CSCO2026`。
