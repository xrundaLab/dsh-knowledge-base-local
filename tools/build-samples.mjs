#!/usr/bin/env node
/**
 * Stage 2 of the cleaning plan: build before/after samples for five
 * representative PDFs. Writes only under /tmp — never touches the knowledge
 * base.
 *
 *   node tools/build-samples.mjs [--out /tmp/hz-kb/samples]
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractPdf } from '../src/extract_pdf.js'
import { cleanPages } from './clean-text.mjs'

const BASE = process.env.GUIDE_DIR ?? ''
if (!BASE) {
  console.error('缺少指南目录：请设置 GUIDE_DIR')
  process.exit(2)
}
const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : '/tmp/hz-kb/samples'
const OCR_BIN = '/tmp/hz-kb/ocr-vision'
const DPI = 200

const samples = [
  {
    name: '01-nccn-gastric-2026',
    title: '2026版NCCN胃癌指南',
    file: join(BASE, 'NCCN指南中英文合集', '（2026.V2）NCCN临床实践指南：胃癌.pdf'),
  },
  {
    name: '02-csco-breast-2026',
    title: '2026版CSCO乳腺癌诊疗指南',
    file: join(BASE, '2026年CSCO指南官方原版', '2026版CSCO乳腺癌诊疗指南.pdf'),
  },
  {
    name: '03-rt-compendium-esophageal-2019',
    title: '2019版中国食管癌放射治疗指南',
    file: '/tmp/rt-guide-2026/decrypted.pdf',
    pages: [27, 40],
  },
  {
    name: '04-target-esophageal-mixed',
    title: '食管癌根治性放疗及靶区勾画',
    file: join(BASE, '20年靶区勾画盘点', '16.食管癌根治性放疗及靶区勾画.pdf'),
  },
  {
    name: '05-target-breast-scan',
    title: '乳腺癌放疗靶区勾画',
    file: join(BASE, '20年靶区勾画盘点', '19.乳腺癌放疗靶区勾画.pdf'),
  },
]

mkdirSync(OUT, { recursive: true })

function quality(text) {
  // Chinese source layouts often put a space between every glyph; collapse
  // those before scoring, otherwise clean text looks fragmented.
  const t = String(text ?? '')
    .replace(/(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '')
    .trim()
  if (t.length < 20) return { usable: false, single: 1, cjk: 0 }
  const tokens = t.split(/\s+/).filter(Boolean)
  const single = tokens.filter((token) => token.length <= 1).length / Math.max(tokens.length, 1)
  const cjk = (t.match(/[\u4e00-\u9fff]/g) ?? []).length / Math.max(t.replace(/\s/g, '').length, 1)
  // Fragmentation is the reliable "text layer is broken" signal for both
  // Chinese and English; CJK ratio only informs the display.
  return { usable: single < 0.45, single: Number(single.toFixed(2)), cjk: Number(cjk.toFixed(2)) }
}

function ocrPage(file, page, workDir) {
  const prefix = join(workDir, `p${page}`)
  execFileSync('pdftoppm', ['-r', String(DPI), '-gray', '-png', '-singlefile', '-f', String(page), '-l', String(page), file, prefix], {
    stdio: 'ignore',
  })
  const png = `${prefix}.png`
  const raw = execFileSync(OCR_BIN, [png]).toString()
  const lines = JSON.parse(raw)
  const text = lines.map((line) => line.text).join('\n').trim()
  const confidence = lines.length === 0 ? 0 : lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length
  return { text, confidence, lines: lines.length }
}

const summary = []
for (const sample of samples) {
  const workDir = join(OUT, sample.name)
  mkdirSync(workDir, { recursive: true })
  const buffer = readFileSync(sample.file)
  const extracted = extractPdf(buffer, { maxPages: 3000 })
  const pageEntries = new Map(extracted.pageEntries.map((entry) => [entry.page, entry.text]))
  // Poppler is the cross-check: pages the plugin extractor still misses (Type3
  // fonts, unusual encodings) usually have text here, and OCR is the last resort.
  const popplerPages = execFileSync('pdftotext', [sample.file, '-'], { maxBuffer: 512 * 1024 * 1024 })
    .toString()
    .split('\f')
  const [from, to] = sample.pages ?? [1, extracted.pages]
  const pagesTotal = to - from + 1

  const before = []
  const entries = []
  let ocrPages = 0
  let ocrConfidenceSum = 0
  let lowConfidencePages = 0
  for (let page = from; page <= to; page++) {
    const raw = pageEntries.get(page) ?? ''
    before.push(`[Page ${page}]\n${raw}`)
    if (quality(raw).usable) {
      entries.push({ page, text: raw, source: 'text' })
      continue
    }
    const fallback = (popplerPages[page - 1] ?? '').trim()
    if (quality(fallback).usable) {
      entries.push({ page, text: fallback, source: 'poppler' })
      continue
    }
    const ocr = ocrPage(sample.file, page, workDir)
    if (ocr.text === '') continue
    ocrPages += 1
    ocrConfidenceSum += ocr.confidence
    if (ocr.confidence < 0.8) lowConfidencePages += 1
    entries.push({ page, text: ocr.text, source: 'ocr' })
  }

  const { text: after, report } = cleanPages(entries, { pagesTotal })
  const beforeText = before.join('\n\n').trim()
  const metrics = {
    title: sample.title,
    file: sample.file,
    pages: pagesTotal,
    textPages: entries.filter((entry) => entry.source === 'text').length,
    popplerPages: entries.filter((entry) => entry.source === 'poppler').length,
    ocrPages,
    ocrAvgConfidence: ocrPages === 0 ? null : Number((ocrConfidenceSum / ocrPages).toFixed(3)),
    lowConfidencePages,
    beforeChars: beforeText.length,
    afterChars: after.length,
    ...report,
  }

  const header = `# ${sample.title}\n\n> 来源：${sample.file}\n> 范围：第 ${from}-${to} 页 · 文字页 ${metrics.textPages} · OCR 页 ${ocrPages}\n\n`
  writeFileSync(join(workDir, 'before.md'), `${header}${beforeText}\n`)
  writeFileSync(join(workDir, 'after.md'), `${header}${after}\n`)
  writeFileSync(join(workDir, 'metrics.json'), `${JSON.stringify(metrics, null, 2)}\n`)
  summary.push(metrics)
  console.log(
    `${sample.name}: ${pagesTotal}页 文字${metrics.textPages} Poppler${metrics.popplerPages} OCR${ocrPages} | 清洗前 ${beforeText.length} 字 → 后 ${after.length} 字 | 删除 水印${report.removed.watermark} 页眉${report.removed.repeated} 页脚${report.removed['page-number']} 联系${report.removed.contact} 期刊${report.removed['journal-header']} | 全角 ${report.fullWidthBefore}→${report.fullWidthAfter}`,
  )
}

const lines = [
  '# 清洗样张报告',
  '',
  '| 样张 | 页数 | 插件文字 | Poppler回退 | OCR页 | 清洗前字符 | 清洗后字符 | 删除水印 | 删除重复行 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...summary.map(
    (m) =>
      `| ${m.title} | ${m.pages} | ${m.textPages} | ${m.popplerPages} | ${m.ocrPages} | ${m.beforeChars} | ${m.afterChars} | ${m.removed.watermark} | ${m.removed.repeated} |`,
  ),
  '',
  '样张目录：`' + OUT + '`',
  '',
]
writeFileSync(join(OUT, 'README.md'), lines.join('\n'))
console.log(`\n样张目录：${OUT}`)
