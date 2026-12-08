#!/usr/bin/env node
/**
 * Rebuild detected tables from OCR text boxes, page by page.
 *
 *   node tools/rebuild-tables.mjs --img-dir <dir> --detect <tables-detect.json>
 *     --book <cleaned.md> --out <cleaned-v3.md> [--pages 45,91] [--json metrics.json]
 *
 * For a page with tables: OCR the page with boxes, keep text outside the table
 * bboxes, rebuild each table as a Markdown table from cell clustering, and
 * replace that page's text. Pages without tables keep the existing cleaned text.
 *
 * This is automated reconstruction: merged cells and multi-level headers are
 * approximate, so the output header carries a review disclaimer.
 */
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const OCR_BIN = '/tmp/hz-kb/ocr-vision'
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const IMG_DIR = option('--img-dir')
const DETECT = JSON.parse(readFileSync(option('--detect'), 'utf8'))
const BOOK = readFileSync(option('--book'), 'utf8')
const OUT = option('--out')
const ONLY = option('--pages')
  ? new Set(option('--pages').split(',').map(Number))
  : null

const corrections = JSON.parse(readFileSync(new URL('./ocr-corrections.json', import.meta.url), 'utf8'))
function correct(text) {
  let out = text
  for (const [from, to] of corrections) out = out.split(from).join(to)
  return out
}

function parseBook(markdown) {
  const pages = new Map()
  for (const part of markdown.split(/(?=\[Page \d+\])/)) {
    const match = /^\[Page (\d+)\]/.exec(part.trim())
    if (!match) continue
    pages.set(Number(match[1]), part.trim().replace(/^\[Page \d+\]\s*/, ''))
  }
  return pages
}

function cluster(values, gap) {
  const sorted = [...values].sort((a, b) => a - b)
  const groups = []
  for (const value of sorted) {
    const last = groups[groups.length - 1]
    if (last && value - last[last.length - 1] <= gap) last.push(value)
    else groups.push([value])
  }
  return groups.map((group) => group.reduce((sum, value) => sum + value, 0) / group.length)
}

function reconstructTable(observations, box) {
  const rows = observations.map((obs) => ({
    text: obs.text.trim(),
    left: obs.left,
    right: obs.right,
    top: obs.top,
    bottom: obs.bottom,
    cy: (obs.top + obs.bottom) / 2,
    cx: (obs.left + obs.right) / 2,
  })).filter((obs) => obs.text !== '')
  if (rows.length === 0) return ''
  const heights = rows.map((row) => row.bottom - row.top).sort((a, b) => a - b)
  const rowGap = Math.max(8, (heights[Math.floor(heights.length / 2)] ?? 20) * 0.7)
  const rowCenters = cluster(rows.map((row) => row.cy), rowGap)
  const colCenters = cluster(rows.map((row) => row.cx), Math.max(20, box.w * 0.02)).sort((a, b) => a - b)

  const grid = rowCenters.map(() => colCenters.map(() => []))
  for (const row of rows) {
    let rowIndex = 0
    let best = Infinity
    rowCenters.forEach((center, index) => {
      const distance = Math.abs(center - row.cy)
      if (distance < best) {
        best = distance
        rowIndex = index
      }
    })
    let colIndex = 0
    best = Infinity
    colCenters.forEach((center, index) => {
      const distance = Math.abs(center - row.cx)
      if (distance < best) {
        best = distance
        colIndex = index
      }
    })
    grid[rowIndex][colIndex].push(row)
  }
  const cells = grid.map((row) => row.map((cell) => correct(cell.sort((a, b) => a.left - b.left).map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim())))
  const width = Math.max(...cells.map((row) => row.length))
  const filled = cells.flat().filter(Boolean).length
  const total = cells.length * width
  const markdown = cells
    .map((row) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |`)
    .join('\n')
  const header = `| ${Array.from({ length: width }, () => ' ').join(' | ')} |`
  const divider = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`
  return {
    markdown: [markdown.split('\n')[0], divider, ...markdown.split('\n').slice(1)].join('\n'),
    rows: cells.length,
    columns: width,
    fill: Number((filled / Math.max(total, 1)).toFixed(2)),
    confidence: Number((filled / Math.max(total, 1)).toFixed(2)),
  }
}

function readingOrder(observations) {
  const sorted = [...observations].sort((a, b) => a.top - b.top || a.left - b.left)
  const out = []
  let line = []
  let lineTop = null
  for (const obs of sorted) {
    if (lineTop === null || Math.abs(obs.top - lineTop) < Math.max(8, (obs.bottom - obs.top) * 0.6)) {
      line.push(obs)
      lineTop = lineTop === null ? obs.top : lineTop
    } else {
      out.push(line.sort((a, b) => a.left - b.left).map((item) => item.text).join(' '))
      line = [obs]
      lineTop = obs.top
    }
  }
  if (line.length) out.push(line.sort((a, b) => a.left - b.left).map((item) => item.text).join(' '))
  return out.join('\n')
}

const pages = parseBook(BOOK)
const metrics = []
const outPages = new Map()

for (let page = 1; page <= 1714; page++) {
  const tables = DETECT[String(page)] ?? []
  if (tables.length === 0 || (ONLY && !ONLY.has(page))) {
    outPages.set(page, pages.get(page) ?? '')
    continue
  }
  const image = `${IMG_DIR}/img-${String(page - 1).padStart(3, '0')}.jpg`
  let observations = []
  try {
    const { stdout } = await execFileAsync(OCR_BIN, [image], { maxBuffer: 64 * 1024 * 1024 })
    observations = JSON.parse(stdout)
  } catch (error) {
    metrics.push({ page, error: String(error?.message ?? error) })
    outPages.set(page, pages.get(page) ?? '')
    continue
  }
  const { stdout: dimensions } = await execFileAsync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', image])
  const pageW = Number(/pixelWidth:\s+(\d+)/.exec(dimensions)?.[1] ?? 0)
  const pageH = Number(/pixelHeight:\s+(\d+)/.exec(dimensions)?.[1] ?? 0)
  const px = observations.map((obs) => ({
    ...obs,
    left: obs.x * pageW,
    right: (obs.x + obs.w) * pageW,
    top: (1 - obs.y - obs.h) * pageH,
    bottom: (1 - obs.y) * pageH,
  }))
  const inside = (obs, box) =>
    obs.left >= box.x - 6 && obs.right <= box.x + box.w + 6 && obs.top >= box.y - 6 && obs.bottom <= box.y + box.h + 6
  const outside = px.filter((obs) => !tables.some((box) => inside(obs, box)))
  const rebuilt = tables.map((box) => reconstructTable(px.filter((obs) => inside(obs, box)), box))
  const pageText = [readingOrder(outside), ...rebuilt.map((table) => table.markdown)].filter(Boolean).join('\n\n')
  outPages.set(page, pageText)
  for (const table of rebuilt) metrics.push({ page, rows: table.rows, columns: table.columns, fill: table.fill })
  if (page % 20 === 0 || (ONLY && ONLY.has(page))) console.log(`p${page}: ${rebuilt.length} table(s) · ${pageText.length} 字`)
}

const body = [...outPages.entries()]
  .filter(([, text]) => text.trim() !== '')
  .map(([page, text]) => `[Page ${page}]\n${text}`)
  .join('\n\n')
const header = [
  '# Gunderson & Tepper 临床放射肿瘤学（第 5 版）',
  '',
  '> 本文由 macOS Vision OCR 生成；表格为自动版面重建，合并单元格与多级表头可能不完整，药物剂量、分期与推荐级别请回查原书。',
  `> 页面：1714 · 表格：${metrics.length} · 自动重建`,
  '',
].join('\n')
writeFileSync(OUT, `${header}${body}\n`)
if (option('--json')) writeFileSync(option('--json'), `${JSON.stringify(metrics, null, 2)}\n`)
console.log(`\nwritten: ${OUT} · ${body.length} 字 · tables ${metrics.length}`)
