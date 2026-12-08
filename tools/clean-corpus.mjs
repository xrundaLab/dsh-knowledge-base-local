#!/usr/bin/env node
/**
 * Full-corpus cleaning dry-run: extract, clean, OCR, and report every PDF
 * under the guideline directory. Writes only under --out; never touches the
 * knowledge base.
 *
 *   node tools/clean-corpus.mjs [--dir <指南目录>] [--out /tmp/hz-kb/cleaned]
 *     [--limit N] [--no-ocr]
 *
 * Resumable: a document with metrics.json already present is skipped.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { extractPdf } from '../src/extract_pdf.js'
import { cleanPages } from './clean-text.mjs'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const BASE = option('--dir', process.env.GUIDE_DIR ?? '')
const OUT = option('--out', '/tmp/hz-kb/cleaned')
const LIMIT = Number(option('--limit', '0')) || 0
const OCR_BIN = '/tmp/hz-kb/ocr-vision'
const DPI = 200
const MAX_PLUGIN_BYTES = 64 * 1024 * 1024
const DEFER_PATTERNS = [/肿瘤放射治疗学/, /Gunderson/i, /放射治疗淋巴结临床靶区勾画/]

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    if (name === '.DS_Store') continue
    const path = join(dir, name)
    const st = statSync(path)
    if (st.isDirectory()) out.push(...walk(path))
    else if (/\.pdf$/i.test(name)) out.push({ path, size: st.size })
  }
  return out
}

function slug(text) {
  return text
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

function collectionOf(rel) {
  if (rel.startsWith('2026年CSCO指南官方原版/')) return 'CSCO2026'
  if (rel.includes('NCCN（英文版）2024.04更新/')) return 'NCCN2024EN'
  if (rel.includes('NCCN（中文版）2024.04更新/')) return 'NCCN2024'
  if (rel.startsWith('NCCN指南中英文合集/')) return 'NCCN2026'
  if (rel.startsWith('20年靶区勾画盘点/')) return '靶区勾画'
  if (rel.startsWith('NCCN指南/')) return 'NCCN2026'
  if (rel.includes('合订本')) return '放疗指南2019-2021'
  return '教材'
}

function quality(text) {
  const t = String(text ?? '')
    .replace(/(?<=[一-鿿])[ \t]+(?=[一-鿿])/g, '')
    .trim()
  if (t.length < 20) return { usable: false, single: 1, cjk: 0 }
  const tokens = t.split(/\s+/).filter(Boolean)
  const single = tokens.filter((token) => token.length <= 1).length / Math.max(tokens.length, 1)
  const cjk = (t.match(/[一-鿿]/g) ?? []).length / Math.max(t.replace(/\s/g, '').length, 1)
  return { usable: single < 0.45, single: Number(single.toFixed(2)), cjk: Number(cjk.toFixed(2)) }
}

function pageText(file, page, workDir) {
  const prefix = join(workDir, `p${page}`)
  execFileSync('pdftoppm', ['-r', String(DPI), '-gray', '-png', '-singlefile', '-f', String(page), '-l', String(page), file, prefix], {
    stdio: 'ignore',
  })
  const lines = JSON.parse(execFileSync(OCR_BIN, [`${prefix}.png`]).toString())
  return {
    text: lines.map((line) => line.text).join('\n').trim(),
    confidence: lines.length === 0 ? 0 : lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length,
  }
}

if (!BASE) {
  console.error('缺少指南目录：--dir 或 GUIDE_DIR')
  process.exit(2)
}
mkdirSync(OUT, { recursive: true })
const files = walk(BASE)
const report = []
let processed = 0
for (const file of files) {
  if (LIMIT > 0 && processed >= LIMIT) break
  const rel = relative(BASE, file.path)
  const collection = collectionOf(rel)
  const title = slug(basename(file.path))
  const docDir = join(OUT, collection, title)
  const metricsPath = join(docDir, 'metrics.json')
  if (existsSync(metricsPath)) continue

  const deferred = DEFER_PATTERNS.some((pattern) => pattern.test(rel)) || file.size > MAX_PLUGIN_BYTES
  try {
    mkdirSync(docDir, { recursive: true })
    let pluginPages = new Map()
    let pluginError = ''
    if (file.size <= MAX_PLUGIN_BYTES) {
      try {
        const extracted = extractPdf(readFileSync(file.path), { maxPages: 3000 })
        pluginPages = new Map(extracted.pageEntries.map((entry) => [entry.page, entry.text]))
        pluginError = extracted.error ?? ''
      } catch (error) {
        pluginError = error instanceof Error ? error.message : String(error)
      }
    }
    const popplerPages = execFileSync('pdftotext', [file.path, '-'], { maxBuffer: 512 * 1024 * 1024 })
      .toString()
      .split('\f')
    // pdftotext ends with a form feed, which yields a trailing empty page.
    if (popplerPages.length > 1 && popplerPages[popplerPages.length - 1].trim() === '') popplerPages.pop()

    const entries = []
    let ocrPages = 0
    let ocrConfidenceSum = 0
    let lowConfidencePages = 0
    let textPages = 0
    let popplerPagesUsed = 0
    for (let page = 1; page <= popplerPages.length; page++) {
      const raw = pluginPages.get(page) ?? ''
      if (quality(raw).usable) {
        entries.push({ page, text: raw })
        textPages++
        continue
      }
      const fallback = (popplerPages[page - 1] ?? '').trim()
      if (quality(fallback).usable) {
        entries.push({ page, text: fallback })
        popplerPagesUsed++
        continue
      }
      if (deferred) continue
      const ocr = pageText(file.path, page, docDir)
      if (ocr.text === '') continue
      ocrPages++
      ocrConfidenceSum += ocr.confidence
      if (ocr.confidence < 0.8) lowConfidencePages++
      entries.push({ page, text: ocr.text })
    }

    const { text, report: cleanReport } = cleanPages(entries, { pagesTotal: popplerPages.length })
    const cjkRatio = text === '' ? 0 : (text.match(/[一-鿿]/g) ?? []).length / Math.max(text.replace(/\s/g, '').length, 1)
    const metrics = {
      rel,
      collection,
      title,
      bytes: file.size,
      pages: popplerPages.length,
      deferred,
      pluginError,
      textPages,
      popplerPages: popplerPagesUsed,
      ocrPages,
      ocrAvgConfidence: ocrPages === 0 ? null : Number((ocrConfidenceSum / ocrPages).toFixed(3)),
      lowConfidencePages,
      language: cjkRatio > 0.2 ? '中文' : '英文',
      ...cleanReport,
    }
    writeFileSync(join(docDir, 'cleaned.md'), `# ${title}\n\n> 来源：${rel}\n\n${text}\n`)
    writeFileSync(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`)
    report.push(metrics)
    processed++
    console.log(
      `${String(processed).padStart(3, '0')} ${metrics.language} ${metrics.deferred ? 'DEFER' : 'ok   '} ${metrics.pages}p 文${textPages}/P${popplerPagesUsed}/O${ocrPages} ${text.length}字 ${rel}`,
    )
  } catch (error) {
    const metrics = { rel, collection, title, bytes: file.size, error: error instanceof Error ? error.message : String(error) }
    writeFileSync(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`)
    report.push(metrics)
    processed++
    console.log(`ERR ${rel} · ${metrics.error}`)
  }
  if (processed % 10 === 0) writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`)
}

// Merge previous runs (resume) for the summary.
const all = []
function collectMetrics(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) collectMetrics(path)
    else if (name === 'metrics.json') all.push(JSON.parse(readFileSync(path, 'utf8')))
  }
}
collectMetrics(OUT)
writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify(all, null, 2)}\n`)

const totals = all.reduce(
  (acc, row) => {
    acc.docs++
    acc.pages += row.pages ?? 0
    acc.textPages += row.textPages ?? 0
    acc.popplerPages += row.popplerPages ?? 0
    acc.ocrPages += row.ocrPages ?? 0
    acc.watermark += row.removed?.watermark ?? 0
    acc.repeated += row.removed?.repeated ?? 0
    acc.pageNumbers += row.removed?.['page-number'] ?? 0
    if (row.deferred) acc.deferred++
    if (row.error) acc.errors++
    return acc
  },
  { docs: 0, pages: 0, textPages: 0, popplerPages: 0, ocrPages: 0, watermark: 0, repeated: 0, pageNumbers: 0, deferred: 0, errors: 0 },
)
const byCollection = {}
for (const row of all) {
  byCollection[row.collection] ??= { docs: 0, ocrPages: 0, deferred: 0 }
  byCollection[row.collection].docs++
  byCollection[row.collection].ocrPages += row.ocrPages ?? 0
  if (row.deferred) byCollection[row.collection].deferred++
}
const md = [
  '# 全量清洗 dry-run 报告',
  '',
  `- 文档：${totals.docs} 份 / ${totals.pages} 页`,
  `- 抽取：插件文字页 ${totals.textPages} · Poppler 回退 ${totals.popplerPages} · OCR ${totals.ocrPages}`,
  `- 删除：水印 ${totals.watermark} 行 · 重复页眉页脚 ${totals.repeated} 行 · 页码 ${totals.pageNumbers} 行`,
  `- 延迟（教材/大文件）：${totals.deferred} 份 · 错误：${totals.errors}`,
  '',
  '| 集合 | 文档 | OCR 页 | 延迟 |',
  '| --- | --- | --- | --- |',
  ...Object.entries(byCollection).map(([name, info]) => `| ${name} | ${info.docs} | ${info.ocrPages} | ${info.deferred} |`),
  '',
]
writeFileSync(join(OUT, 'SUMMARY.md'), md.join('\n'))
console.log(`\n完成：${totals.docs} 份 · 文字 ${totals.textPages} · Poppler ${totals.popplerPages} · OCR ${totals.ocrPages} 页 · 延迟 ${totals.deferred}`)
console.log(`报告：${join(OUT, 'SUMMARY.md')}`)
