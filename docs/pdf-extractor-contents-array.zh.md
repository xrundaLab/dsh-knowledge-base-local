# PDF 解析器需求：支持 `/Contents` 数组与 FlateDecode 降级

状态：部分完成（2026-12-06）
来源：MDT 插件集成验收（2026-12-06）
范围：`src/extract_pdf.js`（纯 JS PDF 文本抽取）

进展（2026-12-06）：

- 失败显式化：只有封面、内容流全部失败的 PDF 现在返回 `ok:false`/`failed:true`；导入时直接拒绝（`kb_import` 返回 `failed: 1` / `imported: 0`，不创建文档），不把封面当正文。
- `/Contents` 数组按顺序补换行拼接；每个流失败带页码/对象号 warning。
- 新增 `tools/pdf-debug.mjs`，逐页打印 `/Contents` 类型、流对象/滤镜/长度/起点/前 8 字节/解码状态。
- 新增 `tools/simulate-pdf-failure.mjs`，本地生成数组、单流损坏、引用数组、间接 `/Length`、封面+全失败等合成 PDF。
- 回归测试：`test/pdf_failure.test.mjs`（数组、单流损坏、封面+全损坏、导入拒绝、普通 PDF）。
- **未完成**：NCCN 真实样本的根因（对象流中的流字典、间接 `/Length`、流字节定位）待真实样本或诊断输出确认；`pdftotext` 兜底工具未做。

## 背景

导入解密后的 NCCN 指南 PDF 时，知识库只抽到封面，正文没有入库。PDF 本身没有加密，`qpdf --show-encryption` 返回 `File is not encrypted`；Poppler `pdftotext -layout` 可以正常抽出全文。

当前导入结果：

- `chars`: 639
- `lines`: 18
- `chunkCount`: 1
- `extract.pages`: 292
- `extract.warnings`:
  - `FlateDecode 解压失败（流可能损坏）`
  - `页面 /Contents 未能解析为内容流（值类型 array）`

## 复现

1. 准备一份页面 `/Contents` 为数组、内容流为 FlateDecode 的 PDF（可用合成 PDF；NCCN 原文有版权，不附）。
2. 导入：

```sh
node kb.mjs import <file>.pdf --collection test --tags test --json
```

3. 观察 `chars`、`chunkCount` 和 `extract.warnings`，并与下面的结果对比：

```sh
pdftotext -layout <file>.pdf -
# 应能抽出完整正文
```

## 期望行为

1. **支持 `/Contents` 数组**：按顺序解析数组里的每个间接流，拼接为页面正文，而不是只解析单个内容流。
2. **单流失败降级**：某个 FlateDecode 流解压失败时，只跳过该流并记 warning，不把整页或整篇降级成封面。
3. **失败要显式**：抽不到正文时明确标记“抽取失败”，不要以 1 chunk 的封面文本入库；否则 RAG 会把封面当成正文命中。
4. **不改变现有行为**：普通 PDF、加密 PDF、扫描件的行为保持现状；加密 PDF 仍然拒绝，不尝试破解。

## 建议实现

- `src/extract_pdf.js`：
  - `renderPage` / `collectPages` 处理 `/Contents` 为 array 的情况，按引用顺序解析并拼接。
  - `decodeStream` 对 FlateDecode 依次尝试 `inflateSync` / `inflateRawSync`；失败时记 warning 并返回空流，不中断整页。
- 可选：新增 `tools/pdf-to-md.mjs`，在系统有 `pdftotext` 时抽全文、按页加 `[Page N]`，再走 `kb_import`；没有 Poppler 时回退到现有纯 JS 路径。
- 回归测试：用合成 PDF 覆盖 `/Contents` array + FlateDecode；断言 `chars`、`chunkCount`、`extract.warnings`。

## 验收标准

- [ ] 导入一份 `/Contents` 为数组的 PDF，`chars > 0`、`chunkCount > 1`，不再出现 `/Contents 未能解析为内容流（值类型 array）`。
- [ ] 单个 FlateDecode 流损坏时，其余正文仍能抽取；warning 只针对该流。
- [ ] 完全抽不到正文时，`kb_import` 的结果明确标记失败，不把封面作为正常正文入库。
- [ ] 合成 PDF 回归测试通过。
- [ ] 可选：`pdftotext` fallback 可用时能抽全文，并保留 `[Page N]` 页标记。

## 临时绕过（已在 MDT 集成中使用）

```sh
pdftotext -layout <file>.pdf <file>.txt
# 按 \f 分页，插入 [Page N]，清理重复版权/打印水印
# 以 .md 导入，PDF 原件作为附件
```

这条路径解决了一次验收，但不应由调用方长期手工承担；应落到 KB 的导入工具里。

## 备注

- NCCN PDF 有版权/授权限制，未附原文；请用合成 PDF 或联系院内部署方获取复现文件。
- 该问题不影响加密 PDF 的拒绝逻辑，只影响“可解析但内容流结构复杂”的 PDF。
