# dsh-plugin（MDT）衔接上下文

交接日期：2026-12-05
读者：在 `dsh-plugin` 项目里改造 MDT 预览/PPT 流程的开发者或 Agent
知识库插件版本：`dsh-knowledge-base-local` **1.2.18**

## 0. 一句话

**知识库插件是被调用方，已经就绪；MDT 工作流、HIS 取数、证据包、PPT schema 和临床口径都在 `dsh-plugin` 里改。** 目标是让 MDT PPT 和对话问答共用同一条“患者事实 + 官方指南证据”的链路。

## 1. 两个项目的边界

| | 本仓库（知识库插件） | `dsh-plugin`（MDT 插件） |
| --- | --- | --- |
| 角色 | 被调用方 | 调用方 |
| 职责 | 入库/索引/集合/会话范围/`kb_*` 工具/引用字段/HTTP API/MCP/更新 | MDT 工作流、`mdt_*` 工具、HIS 取数、预览/PPT schema、临床口径 |
| 不负责 | MDT、HIS、PPT、临床判断 | OCR、向量库、指南入库、检索实现 |

知识库插件**不感知** MDT；改造 MDT 时不需要改知识库插件，除非需要新增接口（见第 9 节）。

## 2. 可直接使用的知识库契约

### 2.1 工具

| 工具 | 入参 | 关键出参 |
| --- | --- | --- |
| `kb_search` | `query`（必填）、`collection`、`tags`、`limit`、`mode` | `results[]`：`docId`、`title`、`collection`、`tags`、`heading`、`snippet`、`score`、`path`、`lineStart`、`lineEnd`、`summary` |
| `kb_read` | `id` 或 `path`，可选 `chunk`/`offset`/`limit` | `id`、`title`、`collection`、`path`、`content`、`heading`、`lineStart`、`lineEnd`、`totalLines` |
| `kb_list` | `collection`、`tag`、`query`、`limit`、`offset`、`sort` | `total`、`docs[]`、`collections[]` |

示例：

```text
kb_search({ query: "结直肠癌 肝转移 转化治疗", tags: "结直肠癌", limit: 8 })
→ results[0] = {
    docId: "k...", title: "2026版CSCO结直肠癌诊疗指南",
    collection: "CSCO2026", tags: ["指南","CSCO","2026","结直肠癌"],
    heading: "结肠癌的治疗原则", lineStart: 83, lineEnd: 140,
    snippet: "对于潜在可切除的患者，应选用 5-FU/LV（或卡培他滨）联合奥沙利铂或伊立替康..."
  }

kb_read({ id: "k...", offset: 80, limit: 80 })
→ content = 该段推荐正文 + 注释，带 lineStart/lineEnd
```

### 2.2 会话范围

- 医生在输入框 chip 选择集合，选择按 SessionId 保存。
- `kb_search` / `kb_list` 未显式给 `collection` 时，自动限定到该会话范围。
- 显式指定范围外的集合会被拒绝（工具报错）。
- `kb_read` 按文档 id 读取，不受范围限制。
- 系统提示会声明“本次会话知识库范围：…”。
- **没有 `kb_scope` 工具**：宿主侧工具不能直接读取范围；模型能从系统提示看到。若 MDT 工作流必须在代码里判断范围，需要知识库插件新增 `kb_scope`（见第 9 节）。

### 2.3 集合与标签

当前真实知识库：

- 根目录：`/Users/liguang/Documents/xRunda/project/AI/github/DSH-Knowledge`
- `CSCO2026`：17 篇，标题为文件名，标签 `指南, CSCO, 2026, <病种>`
- 其他：`default (52)`、`知伴健康 (1)`

检索建议：

- 已知病种时带 `tags`，例如 `tags: "结直肠癌"`；
- 一病种一集合也可；
- 实测 17 篇混检、不带标签：hit@5 37.5%；带病种标签：hit@1/hit@5 100%。

### 2.4 引用与数据限制

- 引用字段：`docId`、`title`、`collection`、`heading`、`lineStart`、`lineEnd`、`path`。
- 指南名称/年份/版本来自文件名与标签，知识库插件不做医学元数据识别。
- **纯文字**：扫描件、图片版 PDF、图片会被拒绝；OCR 不在范围内。
- 表格会被文字层压平：推荐正文和 `[1A类]` 证据类别保留，`Ⅰ/Ⅱ/Ⅲ级推荐` 列不可靠。不要在 PPT/回答里猜推荐级别；需要时用人工校对的 Markdown 表格。
- **禁止**把患者姓名、住院号、检查结果等 HIS 数据写入知识库；患者数据只走 MDT 工具。

## 3. 当前 `dsh-plugin` 的落点

本地仓库：`/Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin`
当前版本：0.4.6

关键文件（已核对存在）：

| 文件 | 当前行为/需要改的地方 |
| --- | --- |
| `skills/mdt-prep/SKILL.md` | 规定 MDT 流程；目前“只整理资料、不写医疗判断”，PPT 的「下一步治疗建议」留空；需要增加指南检索与证据要求 |
| `lib/material.js` | `MATERIAL_SCHEMA` + `validateMaterial`；只认 F 编号事实；需要增加指南证据/推荐字段 |
| `lib/deck.js` | `DECK_SCHEMA` + `validateDeck`；无指南字段；「下一步治疗建议」不进 deck；需要扩展页面与校验 |
| `lib/consult.js` | 对话内诊疗建议问答；目前基于 F 事实，不主动查指南；需要同一套指南证据要求 |
| `lib/render.js` / `lib/pptx.js` | 预览 HTML / PPTX 渲染；需要渲染证据表、推荐表、参考页 |
| `lib/tools.js` | `mdt_*` 工具注册；新增字段或工具时在这里接 |
| `MDT-DSH完整插件-需求与技术方案-2026-10-31.md` | 现有技术方案；改造前先同步更新 |

> 注意：当前 README/技能写的是“只整理资料，不写治疗建议”。这是旧实现口径；本次改造的产品目标是“基于官方指南形成有依据、有引用的推荐，并进入 PPTX”，需要同步修改 skill、schema 和 README。

## 4. 目标证据链

```
HIS 事实（F 编号）
  → 病例摘要 + 3–5 个临床问题
  → kb_search/kb_read（本会话范围；按病种标签）
  → 证据包 Evidence Pack
  → 对话回答 或 MDT 预览/PPTX（同一份证据包）
```

Evidence Pack 建议字段：

```json
{
  "case": { "facts": ["F1","F4"], "diagnosis": "…", "stage": "…", "biomarkers": "…", "ps": "…" },
  "questions": [
    { "id": "Q1", "question": "是否适合转化治疗？", "factRefs": ["F4"], "guidelineRefs": ["G1"] }
  ],
  "guidelines": [
    { "id": "G1", "title": "2026版CSCO结直肠癌诊疗指南", "collection": "CSCO2026",
      "docId": "k...", "heading": "结肠癌的治疗原则", "lineStart": 83, "lineEnd": 140 }
  ],
  "recommendations": [
    { "id": "R1", "questionId": "Q1", "option": "…", "evidenceClass": "1A",
      "applicable": "conditional", "rationale": "…", "guidelineRefs": ["G1"], "factRefs": ["F4"] }
  ],
  "conflicts": [],
  "gaps": [],
  "discussion": []
}
```

规则：

- 每条推荐至少一条 `guidelineRefs`；每条患者相关陈述至少一条 `factRefs`。
- 指南推荐与患者情况不适用的，标 `applicable: false/conditional`，不要硬套。
- 指南之间冲突、指南未覆盖、资料缺口单独列出。
- 所有引用可追溯到 `docId + lineStart/lineEnd + heading`。

## 5. 需要改的地方（按文件）

### 5.1 `skills/mdt-prep/SKILL.md`

增加固定步骤（医生不需要输入提示词）：

1. 取数后，若本会话有知识库范围，先按临床问题调用 `kb_search`（中英文关键词、每个问题 2–3 次），必要时 `kb_read` 读全文。
2. 生成证据表：问题 / 患者事实（F）/ 指南推荐 / 证据类别 / 适用性 / 来源。
3. 预览和 PPT 都引用证据表；对话诊疗建议也引用同一份证据。
4. 不把指南推荐写成患者事实；不猜 `Ⅰ/Ⅱ/Ⅲ`；不把患者数据写入知识库。
5. 输出标注“AI 基于指南生成，需 MDT/上级医师确认”。

### 5.2 `lib/material.js`

- `MATERIAL_SCHEMA` 增加 `guidelineEvidence`、`recommendations`（或多选题/讨论要点）。
- `validateMaterial`：接受 `guidelineRefs`（docId/line/heading）与 F 编号；推荐条目必须两者都有；未知字段校验同步。

### 5.3 `lib/deck.js`

- `DECK_SCHEMA` 增加：
  - `guidelineEvidence`（指南名称/版本/章节/推荐要点/证据类别/来源）
  - `recommendations`（方案、适用条件、证据类别、来源）
  - `applicability`（本例适用性）
  - `references`（参考指南清单）
- `validateDeck`：每条推荐至少一条指南引用；每条病例陈述至少一条 F 编号。
- 移除“下一步治疗建议必须留空”的旧约束；改为填入基于指南的推荐选项，并标注需 MDT 确认。

### 5.4 `lib/render.js` / `lib/pptx.js`

建议页面顺序：

1. 病例摘要
2. 诊断 / 分期 / 分子分型
3. 指南依据（版本、关键推荐、证据类别）
4. 治疗推荐（选项 + 适用条件 + 证据类别 + 出处）
5. 本例适用性（对照 F 事实）
6. 争议 / 证据缺口
7. 下一步建议（首选 + 备选，标注 AI 辅助、MDT 确认）
8. 参考指南清单

沿用院内版式和 30 页上限；表格续页重复表头。

### 5.5 `lib/consult.js`

对话问答与 PPT 使用同一套证据要求：`mdt_consult` 返回事实/缺口后，模型调用 `kb_search`；回答按“患者事实 / 指南推荐 / 适用性 / 缺口”分栏，附免责声明。

### 5.6 `lib/tools.js`

- 若继续让模型直接调用 `kb_search`/`kb_read`，不需要新增工具。
- 若希望代码层强制检索，可新增 `mdt_guideline` 工具；但它会跨插件依赖知识库，建议先保持模型编排。

## 6. 测试与验收（在 dsh-plugin）

用当前真实知识库 `CSCO2026` 跑 3 个病例：

1. 结直肠癌肝转移（转化/可切除性、MSI-H）
2. 胃癌 HER2 阳性一线
3. 非小细胞肺癌 EGFR 突变一线

验收：

- 每次检索都命中正确指南（`title`/`collection`/标签正确）；
- 每条推荐有 `docId + 行号`；每条患者陈述有 F 编号；
- PPT 有指南依据/推荐/适用性/参考页；
- 对话与 PPT 引用同一证据，不矛盾；
- 没有患者数据写入知识库；
- 表格推荐级别不猜；需要级别时使用预置 Markdown。

## 7. 待决策

1. PPT 推荐给“首选 + 备选 + 适用条件”，还是单一推荐？（建议前者）
2. 只接 CSCO，还是同时接 NCCN/ESMO？冲突时按什么优先级？
3. 是否必须显示 `Ⅰ/Ⅱ/Ⅲ级推荐`？如果要，需对重点病种做 Markdown 表格转换。
4. PPT 上的标注与确认流程（AI 辅助、MDT 确认、上级医师签字）。
5. 是否需要知识库插件新增 `kb_scope` 工具（供 MDT 代码读取会话范围）。

## 8. 不要做

- 不要把患者数据写入知识库（`kb_add`）。
- 不要依赖 OCR/扫描件；当前构建拒绝。
- 不要从压平的文本里猜 `Ⅰ/Ⅱ/Ⅲ` 推荐级别。
- 不要把知识库插件改成 MDT 专用；保持被调用方边界。
- 不要改知识库的 `rootDir` 或数据文件来适配 MDT。

## 9. 需要知识库插件配合时

目前**没有阻塞**。若 MDT 改造确实需要以下能力，再向知识库插件提需求：

- `kb_scope` 工具：返回当前会话选中的集合（宿主侧可读）。
- `kb_evidence` 工具：按问题返回结构化证据（目前 `kb_search` + `kb_read` 已够）。
- 指南包监听/自动导入、embedding/rerank、表格 Markdown 支持。

## 10. 给 dsh-plugin Agent 的速用上下文（可复制）

```text
我在 dsh-plugin 里改造 MDT PPT。知识库插件 dsh-knowledge-base-local 1.2.18 已就绪：
- 工具：kb_search / kb_read / kb_list。医生在输入框 chip 选集合；kb_search 未指定 collection 时自动限定会话范围，显式范围外集合会报错；kb_read 按 id 不受限。
- 知识库：CSCO2026（17 篇），tags = 指南, CSCO, 2026, <病种>；按病种 tags 过滤，实测 hit@5 100%。
- 引用字段：docId / title / collection / heading / lineStart / lineEnd / path；正文和 [1A类] 证据类别保留；表格被压平，Ⅰ/Ⅱ/Ⅲ 列不可靠。
- 目标：MDT PPT 必须包含基于官方指南的有引用推荐；对话和 PPT 共用同一证据包（患者 F 事实 + 指南引用）。
- 落点：skills/mdt-prep/SKILL.md；lib/material.js / deck.js 的 schema 与 validator；lib/render.js / pptx.js；lib/consult.js；README 的旧口径。
- 禁止：患者数据写入知识库；用 OCR/扫描件；猜推荐级别；混淆两个项目的职责。
```

## 11. 相关文档

- [知识库项目交接](project-handover.zh.md)
- [院内更新手册](hospital-kb-update-manual.zh.md)
- `dsh-plugin` 本地仓库：`/Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin`
- `dsh-plugin` 现有技术方案：`MDT-DSH完整插件-需求与技术方案-2026-10-31.md`
