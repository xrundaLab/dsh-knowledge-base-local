/**
 * Cleaning rules for extracted guideline text.
 *
 * Applied per page, then re-joined with `[Page N]` markers so citations stay
 * traceable. Every removed line is counted so a dry-run report can show what
 * the rules would delete before anything is written.
 */

const WATERMARK_LINES = [
  /邱立新/,
  /微信号/,
  /免费参与/,
  /万份/,
  /扫码/,
  /二维码/,
  /仅供个人学习/,
  /严禁用于商业/,
  /版权归/,
  /All rights reserved/i,
  /National Comprehensive Cancer Network/i,
  /^Continue$/i,
  /NCCN\.org/i,
  /^Version \d+\.\d{4}/i,
]

const CONTACT_LINES = [
  /^通信作者/,
  /^基金项目/,
  /^DOI[:：\s]/i,
  /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i,
  /^(电话|Tel)[:：\s]/i,
  /^微信[:：]?/,
]

const JOURNAL_HEADER = /(中华放射肿瘤学杂志|中华肿瘤杂志|Chin J (Radiat Oncol|Oncol))/i
const PAGE_NUMBER_ONLY = /^[·\-—\s]*\d{1,4}[·\-—\s]*$/

function normalizeLine(line) {
  return line
    .normalize('NFKC')
    .replace(/[ \t]+/g, ' ')
    .replace(/^\s+|\s+$/g, '')
}

/** Spaced-out watermark, e.g. `本 指 南 由 邱 立 新 ...`. */
function isSpacedWatermark(line) {
  const text = line.trim()
  if (text.length < 10) return false
  const cjk = [...text].filter((ch) => /[一-鿿]/.test(ch)).length
  if (cjk < 5) return false
  const spaces = (text.match(/ /g) ?? []).length
  return spaces / Math.max(cjk, 1) > 0.6
}

function isNoiseLine(line) {
  if (isSpacedWatermark(line)) return 'watermark'
  for (const pattern of WATERMARK_LINES) if (pattern.test(line)) return 'watermark'
  for (const pattern of CONTACT_LINES) if (pattern.test(line)) return 'contact'
  if (JOURNAL_HEADER.test(line) && line.length < 120) return 'journal-header'
  if (PAGE_NUMBER_ONLY.test(line) && line.trim().length <= 4) return 'page-number'
  return ''
}

const END_PUNCTUATION = /[。！？；：、，．,.?!:;)\]}】》」』"”’]$/
const START_STRUCTURE = /^(\d+[.、)）]|#|\[Page |第[一二三四五六七八九十]+[章节]|[（(][一二三四五六七八九十\d]+[)）])/

/** Merge hard-wrapped Chinese lines; never merge into a heading/numbered item. */
function mergeCjkWraps(lines) {
  const out = []
  for (const line of lines) {
    const prev = out[out.length - 1]
    const current = line.trim()
    if (
      prev &&
      prev.trim() !== '' &&
      current !== '' &&
      /[一-鿿]$/.test(prev.trim()) &&
      /^[一-鿿]/.test(current) &&
      !END_PUNCTUATION.test(prev.trim()) &&
      !START_STRUCTURE.test(current)
    ) {
      out[out.length - 1] = `${prev.trimEnd()}${current}`
      continue
    }
    out.push(line)
  }
  return out
}

function normalizeSpacing(text) {
  return text
    // CJK glyphs are often separated by spaces in the source layout; Chinese
    // text never needs them.
    .replace(/(?<=[一-鿿])[ \t]+(?=[一-鿿])/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * @param {Array<{page:number,text:string}>} pageEntries
 * @param {{pagesTotal?:number}} [options]
 */
export function cleanPages(pageEntries, options = {}) {
  const pagesTotal = Math.max(1, options.pagesTotal ?? pageEntries.length)
  const report = {
    pages: pagesTotal,
    pagesWithText: pageEntries.length,
    removed: { watermark: 0, contact: 0, 'journal-header': 0, 'page-number': 0, repeated: 0 },
    fullWidthBefore: 0,
    fullWidthAfter: 0,
    replacementBefore: 0,
    replacementAfter: 0,
  }

  const normalizedPages = pageEntries.map((entry) => {
    const lines = entry.text.split('\n').map(normalizeLine)
    report.fullWidthBefore += (entry.text.match(/[Ａ-Ｚａ-ｚ０-９]/g) ?? []).length
    report.replacementBefore += (entry.text.match(/�/g) ?? []).length
    return { page: entry.page, lines }
  })

  // Repeated headers/footers: normalized line on >= 40% of pages.
  const counts = new Map()
  for (const { lines } of normalizedPages) {
    const seen = new Set()
    for (const line of lines) {
      const key = line.replace(/\d+/g, '#').replace(/\s+/g, '').toLowerCase()
      if (key.length < 4 || key.length > 100 || seen.has(key)) continue
      seen.add(key)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const repeated = new Set(
    [...counts.entries()]
      .filter(([, count]) => count >= Math.max(3, Math.ceil(pagesTotal * 0.4)))
      .map(([key]) => key),
  )

  const cleaned = normalizedPages.map(({ page, lines }) => {
    const kept = []
    for (const line of lines) {
      if (line === '') continue
      const reason = isNoiseLine(line)
      if (reason) {
        report.removed[reason] += 1
        continue
      }
      const key = line.replace(/\d+/g, '#').replace(/\s+/g, '').toLowerCase()
      if (repeated.has(key)) {
        report.removed.repeated += 1
        continue
      }
      kept.push(line)
    }
    const merged = mergeCjkWraps(kept)
    return { page, text: normalizeSpacing(merged.join('\n')) }
  })

  const body = cleaned
    .filter((entry) => entry.text !== '')
    .map((entry) => `[Page ${entry.page}]\n${entry.text}`)
    .join('\n\n')

  report.fullWidthAfter = (body.match(/[Ａ-Ｚａ-ｚ０-９]/g) ?? []).length
  report.replacementAfter = (body.match(/�/g) ?? []).length
  report.chars = body.length
  report.lines = body === '' ? 0 : body.split('\n').length
  return { text: body, report }
}
