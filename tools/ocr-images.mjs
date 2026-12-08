#!/usr/bin/env node
/**
 * OCR a directory of page images (one JPEG/PNG per page, numbered in page
 * order) with macOS Vision, in parallel, then assemble the cleaned Markdown.
 *
 *   node tools/ocr-images.mjs --dir <imgdir> --title <标题> [--pages 1714]
 *     [--workers 6] [--out <dir>] [--import] [--collection 指南-清洗版-教材]
 *
 * Resumable: pages already in pages.jsonl are skipped.
 */
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'

const execFileAsync = promisify(execFile)
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const OCR_BIN = '/tmp/hz-kb/ocr-vision'
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const DIR = option('--dir')
const TITLE = option('--title', '未命名')
const OUT = option('--out', join(DIR, '..', `${basename(DIR)}-ocr`))
const WORKERS = Number(option('--workers', '6')) || 6
const DO_IMPORT = args.includes('--import')
const COLLECTION = option('--collection', '指南-清洗版-教材')

if (!DIR || !existsSync(DIR)) {
  console.error('usage: node tools/ocr-images.mjs --dir <imgdir> --title <标题> [--workers 6] [--import]')
  process.exit(2)
}
mkdirSync(OUT, { recursive: true })
const pagesFile = join(OUT, 'pages.jsonl')
const cleanedFile = join(OUT, 'cleaned.md')
const metricsFile = join(OUT, 'metrics.json')

const images = readdirSync(DIR)
  .filter((name) => /\.(jpe?g|png|tiff?|bmp)$/i.test(name))
  .map((name) => ({ name, index: Number((/(\d+)/.exec(name) ?? [])[1] ?? -1) }))
  .filter((item) => item.index >= 0)
  .sort((a, b) => a.index - b.index)
if (images.length === 0) {
  console.error('目录里没有图片')
  process.exit(2)
}

const done = new Set()
if (existsSync(pagesFile)) {
  for (const line of readFileSync(pagesFile, 'utf8').split('\n')) {
    if (line.trim() === '') continue
    try {
      done.add(JSON.parse(line).page)
    } catch {
      /* ignore */
    }
  }
}
const total = images.length
console.log(`title  : ${TITLE}`)
console.log(`images : ${total}（已完成 ${done.size}）· workers=${WORKERS}`)

const started = Date.now()
let cursor = 0
let finished = 0
async function worker() {
  while (true) {
    const i = cursor++
    if (i >= total) return
    const page = images[i].index + 1
    if (done.has(page)) {
      finished++
      continue
    }
    const imagePath = join(DIR, images[i].name)
    try {
      const { stdout } = await execFileAsync(OCR_BIN, [imagePath], { maxBuffer: 32 * 1024 * 1024 })
      const lines = JSON.parse(stdout)
      const text = lines.map((line) => line.text).join('\n').trim()
      const confidence = lines.length === 0 ? 0 : lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length
      appendFileSync(pagesFile, `${JSON.stringify({ page, text, confidence: Number(confidence.toFixed(3)), lines: lines.length })}\n`)
    } catch (error) {
      appendFileSync(pagesFile, `${JSON.stringify({ page, text: '', confidence: 0, lines: 0, error: String(error?.message ?? error) })}\n`)
      console.log(`p${page} ERR ${error?.message ?? error}`)
    }
    finished++
    if (finished % 50 === 0 || finished === total) {
      const elapsed = (Date.now() - started) / 1000
      console.log(`${finished}/${total} · ${elapsed.toFixed(0)}s · ${(finished / Math.max(elapsed, 1)).toFixed(1)} 页/秒`)
    }
  }
}
await Promise.all(Array.from({ length: WORKERS }, () => worker()))

// Assemble cleaned Markdown.
const corrections = JSON.parse(readFileSync(join(REPO, 'tools/ocr-corrections.json'), 'utf8'))
const pages = new Map()
for (const line of readFileSync(pagesFile, 'utf8').split('\n')) {
  if (line.trim() === '') continue
  try {
    pages.set(JSON.parse(line).page, JSON.parse(line))
  } catch {
    /* ignore */
  }
}
let corrected = 0
const lowConfidence = []
const parts = []
for (let page = 1; page <= total; page++) {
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
  `> 来源：${basename(DIR)} · ${total} 页 · 纠错 ${corrected} 处 · 低置信度页 ${lowConfidence.length} 页`,
  '',
].join('\n')
writeFileSync(cleanedFile, `${header}${body}\n`)
const metrics = {
  title: TITLE,
  sourceImages: DIR,
  collection: COLLECTION,
  pages: total,
  pagesWithText: parts.length,
  chars: body.length,
  corrected,
  lowConfidencePages: lowConfidence.length,
  lowConfidenceSample: lowConfidence.slice(0, 40),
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
    source: { type: 'file', name: basename(DIR) },
  })
  console.log(`${doc.deduped ? '已存在' : '新增'} ${COLLECTION} · ${TITLE} · ${doc.id}`)
}
