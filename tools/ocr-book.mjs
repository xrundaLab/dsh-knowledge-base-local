#!/usr/bin/env node
/**
 * OCR one scanned book, page by page, with macOS Vision, then (optionally)
 * import the cleaned Markdown into a knowledge-base collection.
 *
 *   node tools/ocr-book.mjs --file <book.pdf> --title <标题> [--import]
 *     [--collection 指南-清洗版-教材] [--out /tmp/hz-kb/books/<slug>]
 *     [--dpi 300] [--limit N] [--home DSH_HOME] [--root 根目录]
 *
 * Resumable: completed pages are appended to pages.jsonl and skipped on rerun.
 * Page PNGs are deleted immediately after OCR (1,700 pages would be ~8 GB).
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const FILE = option('--file')
const TITLE = option('--title', basename(FILE ?? '').replace(/\.pdf$/i, ''))
const COLLECTION = option('--collection', '指南-清洗版-教材')
const OUT = option('--out', `/tmp/hz-kb/books/${(basename(FILE ?? 'book').replace(/\.pdf$/i, '')).replace(/[^\p{L}\p{N}]+/gu, '-')}`)
const DPI = option('--dpi', '300')
const LIMIT = Number(option('--limit', '0')) || 0
const DO_IMPORT = args.includes('--import')
const OCR_BIN = '/tmp/hz-kb/ocr-vision'

if (!FILE || !existsSync(FILE)) {
  console.error('usage: node tools/ocr-book.mjs --file <book.pdf> --title <标题> [--import] [--out dir]')
  process.exit(2)
}
mkdirSync(OUT, { recursive: true })
const pagesFile = join(OUT, 'pages.jsonl')
const metricsFile = join(OUT, 'metrics.json')
const cleanedFile = join(OUT, 'cleaned.md')

const totalPages = Number(execFileSync('pdfinfo', [FILE]).toString().match(/^Pages:\s+(\d+)/m)?.[1] ?? 0)
const done = new Set()
if (existsSync(pagesFile)) {
  for (const line of readFileSync(pagesFile, 'utf8').split('\n')) {
    if (line.trim() === '') continue
    try {
      done.add(JSON.parse(line).page)
    } catch {
      /* ignore half-written line */
    }
  }
}
console.log(`book    : ${TITLE}`)
console.log(`pages   : ${totalPages}（已完成 ${done.size}）`)
console.log(`out     : ${OUT}`)

const started = Date.now()
const last = LIMIT > 0 ? Math.min(LIMIT, totalPages) : totalPages
for (let page = 1; page <= last; page++) {
  if (done.has(page)) continue
  const prefix = join(OUT, `p${page}`)
  try {
    execFileSync('pdftoppm', ['-r', DPI, '-gray', '-png', '-singlefile', '-f', String(page), '-l', String(page), FILE, prefix], {
      stdio: 'ignore',
    })
    const lines = JSON.parse(execFileSync(OCR_BIN, [`${prefix}.png`]).toString())
    const text = lines.map((line) => line.text).join('\n').trim()
    const confidence = lines.length === 0 ? 0 : lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length
    appendFileSync(pagesFile, `${JSON.stringify({ page, text, confidence: Number(confidence.toFixed(3)), lines: lines.length })}\n`)
  } catch (error) {
    appendFileSync(pagesFile, `${JSON.stringify({ page, text: '', confidence: 0, lines: 0, error: String(error?.message ?? error) })}\n`)
    console.log(`p${page} ERR ${error?.message ?? error}`)
  } finally {
    try {
      unlinkSync(`${prefix}.png`)
    } catch {
      /* already gone */
    }
  }
  if (page % 25 === 0 || page === last) {
    const elapsed = ((Date.now() - started) / 1000).toFixed(0)
    const rate = (page / Math.max(Number(elapsed), 1)).toFixed(2)
    console.log(`p${page}/${last} · ${elapsed}s · ${rate} 页/秒`)
  }
}

// Build the cleaned Markdown from the page log.
const corrections = JSON.parse(readFileSync(join(REPO, 'tools/ocr-corrections.json'), 'utf8'))
const pages = new Map()
for (const line of readFileSync(pagesFile, 'utf8').split('\n')) {
  if (line.trim() === '') continue
  try {
    const row = JSON.parse(line)
    pages.set(row.page, row)
  } catch {
    /* ignore */
  }
}
let corrected = 0
const lowConfidence = []
const parts = []
for (let page = 1; page <= totalPages; page++) {
  const row = pages.get(page)
  if (!row) continue
  let text = row.text ?? ''
  for (const [from, to] of corrections) {
    if (!text.includes(from)) continue
    corrected += text.split(from).length - 1
    text = text.split(from).join(to)
  }
  if (row.confidence > 0 && row.confidence < 0.8) lowConfidence.push(page)
  if (text.trim() === '') continue
  parts.push(`[Page ${page}]\n${text}`)
}
const body = parts.join('\n\n')
const header = [
  `# ${TITLE}`,
  '',
  '> 本文由 macOS Vision OCR 生成，药物剂量、分期与推荐级别请回查原书。',
  `> 来源：${basename(FILE)} · ${totalPages} 页 · 纠错 ${corrected} 处 · 低置信度页 ${lowConfidence.length} 页`,
  '',
].join('\n')
writeFileSync(cleanedFile, `${header}${body}\n`)
const metrics = {
  title: TITLE,
  file: FILE,
  collection: COLLECTION,
  pages: totalPages,
  pagesWithText: parts.length,
  chars: body.length,
  corrected,
  lowConfidencePages: lowConfidence.length,
  lowConfidenceSample: lowConfidence.slice(0, 30),
  elapsedSeconds: Number(((Date.now() - started) / 1000).toFixed(0)),
  completedAt: new Date().toISOString(),
}
writeFileSync(metricsFile, `${JSON.stringify(metrics, null, 2)}\n`)
console.log(`\ncleaned: ${cleanedFile} · ${body.length} 字 · 纠错 ${corrected} · 低置信度 ${lowConfidence.length} 页`)

if (DO_IMPORT) {
  const { KnowledgeStore } = await import(pathToFileURL(`${REPO}/src/store.js`))
  const { loadSettings, normalizeSettings } = await import(pathToFileURL(`${REPO}/src/settings.js`))
  if (option('--home')) process.env.DSH_HOME = option('--home').replace(/^~(?=$|[\\/])/, process.env.HOME ?? '')
  let settings = await loadSettings()
  if (option('--root')) settings = normalizeSettings({ ...settings, rootDir: option('--root') })
  settings = normalizeSettings({ ...settings, import: { ...settings.import, maxFileBytes: 32 * 1024 * 1024 } })
  const store = new KnowledgeStore(settings, null)
  await store.loadSecurity()
  if (store.locked) {
    console.error('知识库已加密锁定：请先解锁')
    process.exit(1)
  }
  await store.init()
  const doc = await store.add({
    text: body,
    title: TITLE,
    collection: COLLECTION,
    tags: ['教材', '放射肿瘤学', 'OCR'],
    source: { type: 'file', name: basename(FILE) },
  })
  console.log(`${doc.deduped ? '已存在' : '新增'} ${COLLECTION} · ${TITLE} · ${doc.id}`)
}
