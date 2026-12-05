# MDT + 指南证据改造 · Agent 任务书

> 你是 `dsh-plugin`（MDT 插件）项目的 Agent。**把本文件当作任务简报**：先读完，再按第 6 节顺序工作。不要修改知识库插件仓库 `dsh-knowledge-base-local`。

交接日期：2026-12-05
知识库插件：`dsh-knowledge-base-local` **1.2.18**（已就绪，被调用方）
MDT 插件本地仓库：`/Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin`
当前版本：0.4.6

## 0. 运行环境（先对齐，避免看错 DSH_HOME）

实际运行的是 **xRuns Harness**：

- `DSH_HOME=/Users/liguang/.xruns-harness/default`
- profile：`/Users/liguang/.xruns-harness/default/profiles/desktop`
- 该 profile 的 `dsh-knowledge-base-local` 版本：**1.2.18**
  （校验：`node -e "console.log(require('/Users/liguang/.xruns-harness/default/profiles/desktop/node_modules/dsh-knowledge-base-local/package.json').version)"`）

**不要看 `~/.dsh`**：那是另一个 DSH home，`~/.dsh/profiles/desktop` 里装的是 `@lemoncat7/dsh-knowledge 2.23.2`，与本项目无关。`1.2.6` 是误读或陈旧副本，磁盘上实际只有 1.2.18；若看到 1.2.6，请把绝对路径和命令发出来。

## 1. 开始前（先做这 5 件事）

1. `cd /Users/liguang/Documents/xRunda/project/AI/github/dsh-plugin`
2. `git status`：仓库里有未提交的 docs/图片文件；**先确认并保留用户改动**，不要覆盖。
3. 读现有实现：
   - `skills/mdt-prep/SKILL.md`
   - `lib/material.js`
   - `lib/deck.js`
   - `lib/consult.js`
   - `lib/render.js`
   - `lib/pptx.js`
   - `lib/tools.js`
   - `README.md`
   - `MDT-DSH完整插件-需求与技术方案-2026-10-31.md`
4. 确认 DSH 里知识库插件为 1.2.18，集合 `CSCO2026` 有 17 篇（标题为文件名，标签含病种）。如果不符合，先问人，不要自己改知识库数据。
5. 先输出一份**改动计划**（要改哪些文件、哪些 schema、如何验收），再开始改代码。

## 2. 目标（产品口径）

**MDT PPT 必须包含基于官方指南、有出处、可核对的诊疗推荐；对话问答和 PPT 共用同一条证据链。**

- 医生只需要在输入框选指南集合、说“准备 XX 科 XXX 的 MDT”，**不需要输入提示词或工具名**。
- 当前 README/skill 的“只整理资料、不写治疗建议、下一步治疗建议留空”是旧口径，本次要改。
- 推荐必须区分：患者事实（F 编号）、指南推荐（指南 docId + 行号）、适用性判断、资料缺口。
- 输出标注“AI 基于指南生成，需 MDT/上级医师确认”。

## 3. 两个项目的边界

| | 知识库插件（不要改） | 本项目 `dsh-plugin`（要改） |
| --- | --- | --- |
| 角色 | 被调用方 | 调用方 |
| 职责 | 入库/索引/集合/会话范围/`kb_*` 工具/引用字段 | MDT 工作流、`mdt_*` 工具、HIS 取数、预览/PPT schema、临床口径 |
| 不负责 | MDT、HIS、PPT、临床判断 | OCR、向量库、指南入库、检索实现 |

如果确实需要知识库插件新增接口（例如 `kb_scope`），**停下来写清需求给人类**，不要改那个仓库。

## 4. 可直接使用的知识库契约（关键上下文）

### 3.1 工具

| 工具 | 入参 | 关键出参 |
| --- | --- | --- |
| `kb_search` | `query`（必填）、`collection`、`tags`、`limit`、`mode` | `results[]`：`docId`、`title`、`collection`、`tags`、`heading`、`snippet`、`score`、`path`、`lineStart`、`lineEnd`、`summary` |
| `kb_read` | `id` 或 `path`，可选 `chunk`/`offset`/`limit` | `id`、`title`、`collection`、`path`、`content`、`heading`、`lineStart`、`lineEnd`、`totalLines` |
| `kb_list` | `collection`、`tag`、`query`、`limit`、`offset`、`sort` | `total`、`docs[]`、`collections[]` |

示例：

```text
kb_search({ query: "结直肠癌 肝转移 转化治疗", tags: "结直肠癌", limit: 8 })

→ results[0] = {
    docId: "k...",
    title: "2026版CSCO结直肠癌诊疗指南",
    collection: "CSCO2026",
    tags: ["指南","CSCO","2026","结直肠癌"],
    heading: "结肠癌的治疗原则",
    lineStart: 83,
    lineEnd: 140,
    snippet: "对于潜在可切除的患者，应选用 5-FU/LV（或卡培他滨）联合奥沙利铂或伊立替康..."
  }

kb_read({ id: "k...", offset: 80, limit: 80 })
→ content：该段推荐正文 + 注释，带 lineStart/lineEnd
```

### 3.2 会话范围

- 医生在输入框 chip 选集合，按 SessionId 保存。
- `kb_search` / `kb_list` 未指定 `collection` 时，自动限定到该会话范围。
- 显式指定范围外的集合会被拒绝（工具报错）。
- `kb_read` 按文档 id 读取，不受范围限制。
- 系统提示会声明“本次会话知识库范围：…”。
- **没有 `kb_scope` 工具**：宿主侧 `mdt_*` 代码不能直接读范围；模型能从系统提示看到。若工作流必须在代码里判断范围，需要向知识库插件提需求。

### 3.3 当前数据

- 知识库根目录：`/Users/liguang/Documents/xRunda/project/AI/github/DSH-Knowledge`
- 集合：`CSCO2026`（17 篇）、`default`（52）、`知伴健康`（1）
- 标签：`指南, CSCO, 2026, <病种>`；按病种过滤，实测 hit@1/hit@5 100%
- 文件标题 = 文件名（如 `2026版CSCO结直肠癌诊疗指南`）

### 3.4 引用与限制

- 引用字段：`docId`、`title`、`collection`、`heading`、`lineStart`、`lineEnd`、`path`。
- 纯文字：扫描件/图片版 PDF/图片会被拒绝；不做 OCR。
- 表格被文字层压平：正文和 `[1A类]` 证据类别保留，`Ⅰ/Ⅱ/Ⅲ级推荐` 列不可靠。
- **禁止**把患者数据写入知识库（`kb_add`）。

## 5. 当前 dsh-plugin 的状态（已核对 0.4.6）

| 文件 | 当前行为/需要改 |
| --- | --- |
| `skills/mdt-prep/SKILL.md` | “只整理资料、不写医疗判断”；PPT「下一步治疗建议」留空；需增加指南检索与证据要求 |
| `lib/material.js` | `MATERIAL_SCHEMA` / `validateMaterial`；只认 F 编号；需增加指南证据、推荐字段 |
| `lib/deck.js` | `DECK_SCHEMA` / `validateDeck`；无指南字段；「下一步治疗建议」不进 deck；需扩展 |
| `lib/consult.js` | 对话诊疗问答；目前基于 F 事实，不查指南；需同一套证据要求 |
| `lib/render.js` / `lib/pptx.js` | 预览 HTML / PPTX；需渲染证据表、推荐表、参考页 |
| `lib/tools.js` | `mdt_*` 注册；新增字段/工具时在这里接 |
| `README.md` / 技术方案 | 旧口径；改造后同步更新 |

## 6. 改造顺序

### 6.1 `skills/mdt-prep/SKILL.md`

增加固定步骤（医生零操作）：

1. 取数后，若本会话有知识库范围，按临床问题调用 `kb_search`（中英文关键词、每问题 2–3 次），必要时 `kb_read`。
2. 生成证据表：问题 / 患者事实（F）/ 指南推荐 / 证据类别 / 适用性 / 来源。
3. 预览、PPT、对话问答都引用同一份证据。
4. 不把指南推荐写成患者事实；不猜 `Ⅰ/Ⅱ/Ⅲ`；不把患者数据写入知识库。
5. 输出标注“AI 基于指南生成，需 MDT/上级医师确认”。

### 6.2 `lib/material.js`

- `MATERIAL_SCHEMA` 增加：
  - `guidelineEvidence[]`：`id`（如 `L1`）、`docId`、`title`、`collection`、`heading`、`lineStart`、`lineEnd`、`quote`
  - `recommendations[]`：`id`（如 `R1`）、`questionId`、`option`、`evidenceClass`、`applicable`（true/false/conditional）、`rationale`、`guidelineRefs: ["L1"]`、`factRefs: ["F3"]`
- `validateMaterial`：推荐条目必须同时有 `guidelineRefs` 和 `factRefs`；引用必须存在；未知字段校验同步。

### 6.3 `lib/deck.js`

- `DECK_SCHEMA` 增加：
  - `guidelineEvidence`（指南依据）
  - `recommendations`（治疗推荐）
  - `applicability`（本例适用性）
  - `references`（参考指南清单）
- `validateDeck`：每条推荐至少一条指南引用；每条病例陈述至少一条 F 编号。
- **移除**“下一步治疗建议必须留空”的旧约束；改为填入基于指南的推荐选项，标注需 MDT 确认。

### 6.4 `lib/render.js` / `lib/pptx.js`

建议页面顺序：

1. 病例摘要
2. 诊断 / 分期 / 分子分型
3. 指南依据（版本、关键推荐、证据类别）
4. 治疗推荐（选项 + 适用条件 + 证据类别 + 出处）
5. 本例适用性（对照 F 事实）
6. 争议 / 证据缺口
7. 下一步建议（首选 + 备选，标注 AI 辅助、MDT 确认）
8. 参考指南清单

沿用院内版式与 30 页上限；表格续页重复表头。

### 6.5 `lib/consult.js`

对话问答与 PPT 使用同一套证据要求：`mdt_consult` 返回事实/缺口后，模型调用 `kb_search`；回答按“患者事实 / 指南推荐 / 适用性 / 缺口”分栏，附免责声明。

### 6.6 `lib/tools.js`

- 若继续让模型直接调用 `kb_search`/`kb_read`，不需要新增工具。
- 若希望代码层强制检索，可新增 `mdt_guideline` 工具；但它会跨插件依赖知识库，建议先保持模型编排。

### 6.7 文档与测试

- 更新 `README.md` 与技术方案，删除“只整理资料、不写建议”的旧口径。
- 在 `test/` 增加 fixture：结直肠癌肝转移、胃癌 HER2、NSCLC EGFR。
- 测试时可在 DSH 里用真实 `CSCO2026` 集合跑；不要在测试里写患者数据进知识库。

## 7. Evidence Pack 建议 schema

```json
{
  "case": {
    "facts": ["F1", "F4"],
    "diagnosis": "…",
    "stage": "…",
    "biomarkers": "…",
    "ps": "…"
  },
  "questions": [
    { "id": "Q1", "question": "是否适合转化治疗？", "factRefs": ["F4"], "guidelineRefs": ["L1"] }
  ],
  "guidelineEvidence": [
    {
      "id": "L1",
      "docId": "k...",
      "title": "2026版CSCO结直肠癌诊疗指南",
      "collection": "CSCO2026",
      "heading": "结肠癌的治疗原则",
      "lineStart": 83,
      "lineEnd": 140,
      "quote": "…"
    }
  ],
  "recommendations": [
    {
      "id": "R1",
      "questionId": "Q1",
      "option": "…",
      "evidenceClass": "1A",
      "applicable": "conditional",
      "rationale": "…",
      "guidelineRefs": ["L1"],
      "factRefs": ["F4"]
    }
  ],
  "conflicts": [],
  "gaps": [],
  "discussion": []
}
```

## 8. 检索与引用建议

- 每个临床问题 2–3 次查询，中英文各一次，例如：
  - `结直肠癌 肝转移 转化治疗 可切除`
  - `colon cancer liver metastasis conversion therapy resectable`
  - `结直肠癌 MSI-H dMMR 一线 免疫治疗`
- 已知病种时带 `tags`（如 `结直肠癌`）；不要跨病种混检。
- 引用到 `docId + lineStart/lineEnd + heading`；不要只写“指南推荐”。
- 证据类别只用原文里出现的 `[1A类]`/`[2A类]`；不要补 `Ⅰ/Ⅱ/Ⅲ`。

## 9. 验收（3 个病例）

1. 结直肠癌肝转移（转化/可切除性、MSI-H）
2. 胃癌 HER2 阳性一线
3. 非小细胞肺癌 EGFR 突变一线

检查：

- 检索命中正确指南，引用带 docId/行号；
- PPT 有指南依据/推荐/适用性/参考页；
- 每条推荐有指南引用，每条病例陈述有 F 编号；
- 对话与 PPT 引用同一证据，不矛盾；
- 无患者数据写入知识库；
- 不猜表格推荐级别。

## 10. 需要人类拍板的点（先按默认做，遇到再问）

| 决策 | 默认建议 |
| --- | --- |
| 推荐形式 | 首选 + 备选 + 适用条件（不是单一方案） |
| 指南范围 | 只用本会话选中的集合；多指南冲突时并列展示并标注 |
| `Ⅰ/Ⅱ/Ⅲ级推荐` | 不显示；只显示证据类别 + 原文；需要时由人类提供校对 Markdown |
| 标注 | 每页/回答标“AI 基于指南，需 MDT 确认” |
| 是否新增 `mdt_guideline` 工具 | 先不加；模型调用 `kb_search`/`kb_read` |

## 11. 绝对不要做

- 不要修改 `dsh-knowledge-base-local` 仓库或它的知识库数据。
- 不要把患者姓名、住院号、检查结果等写入知识库。
- 不要依赖 OCR/扫描件；当前构建拒绝。
- 不要从压平文本里猜 `Ⅰ/Ⅱ/Ⅲ`。
- 不要在没有医生确认的情况下调用 `mdt_ppt`（沿用现有 `previewVersion` 门槛）。
- 不要为了适配 MDT 改知识库的集合/标签命名；如有需要，走人类确认。

## 12. 第一个 checkpoint

读完本文件后，先给人类一份 5–10 行的计划：

- 要改的文件；
- 新增的 schema 字段；
- 页面结构；
- 测试用例；
- 需要人类确认的决策。

确认后再动代码。若知识库插件/集合不符合预期，先停下来问人类。
