#!/usr/bin/env node
/**
 * Import the cleaned corpus into new collections. Applies the four agreed
 * fixes: compendium split, 中国淋巴瘤 collection, NCCN 2026 English tag, and
 * page-level ad removal. Scope: Chinese clinical editions + latest version per
 * disease; patient guides and English 2024.04 stay out.
 *
 *   node tools/import-cleaned.mjs [--dry-run] [--json report.json]
 *     [--home DSH_HOME] [--root 知识库根目录] [--cleaned /tmp/hz-kb/cleaned]
 *
 * Collections are prefixed with `指南-清洗版-` so the old ones stay untouched.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const { KnowledgeStore } = await import(pathToFileURL(`${REPO}/src/store.js`))
const { loadSettings, normalizeSettings } = await import(pathToFileURL(`${REPO}/src/settings.js`))

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const DRY = args.includes('--dry-run')
const CLEANED = option('--cleaned', '/tmp/hz-kb/cleaned')
const PREFIX = '指南-清洗版-'

if (option('--home')) process.env.DSH_HOME = option('--home').replace(/^~(?=$|[\\/])/, process.env.HOME ?? '')
let settings = await loadSettings()
if (option('--root')) settings = normalizeSettings({ ...settings, rootDir: option('--root') })
settings = normalizeSettings({ ...settings, import: { ...settings.import, maxFileBytes: 32 * 1024 * 1024 } })
const root = settings.rootDir
if (!root) {
  console.error('知识库根目录未配置')
  process.exit(2)
}

const AD_PATTERN = /微信号|扫码|免费|联系方式|电话|关注|公众号|福利|领取|咨询群|加微信/g
const PHONE = /\b1[3-9]\d{9}\b/

function isAdPage(text) {
  const hits = (text.match(AD_PATTERN) ?? []).length
  return hits >= 4 || (hits >= 2 && PHONE.test(text))
}

function dropAdPages(markdown) {
  const parts = markdown.split(/(?=\[Page \d+\])/)
  const kept = []
  let dropped = 0
  for (const part of parts) {
    if (part.trim() === '') continue
    if (isAdPage(part)) {
      dropped++
      continue
    }
    kept.push(part)
  }
  return { text: kept.join('').trim(), dropped }
}

function stripHeader(markdown) {
  return markdown.replace(/^# .*\n\n> 来源：.*\n\n/, '')
}

function nccnDisease(title) {
  return title
    .replace(/NCCN临床实践指\s*南[：:]/g, '')
    .replace(/NCCN指南中文版|NCCN中文指南|NCCN指南|NCCN/g, '')
    .replace(/20\d{2}/g, '')
    .replace(/[.．]?[vV]\d+/g, '')
    .replace(/[（(]中文版[)）]/g, '')
    .replace(/中文版|中文/g, '')
    .replace(/[-—－][一-龥]{2}$/g, '')
    .replace(/[（）()\s]/g, '')
    .replace(/[-—－、,，.。:：;；]+$/g, '')
    .trim()
}

function rtDisease(title) {
  return title
    .replace(/^20\d{2}版/, '')
    .replace(/中国/g, '')
    .replace(/(放射治疗|放疗|临床操作|实践|安全|规范化管理|近距离腔内|二维治疗技术规范|专家共识|临床指南|指南|共识)/g, '')
    .replace(/[的及和与\-—－、,，.。]+$/g, '')
    .trim()
}

function rankOf(title) {
  const year = Number((/(20\d{2})/.exec(title) ?? [])[1] ?? 0)
  const version = Number((/[.．]?[vV](\d+)(?!.*[vV]\d)/.exec(title) ?? [])[1] ?? 0)
  return [year, version]
}

function walkMetrics(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walkMetrics(path, out)
    else if (name === 'metrics.json') out.push({ dir, ...JSON.parse(readFileSync(path, 'utf8')) })
  }
  return out
}

const metrics = walkMetrics(CLEANED)
const rows = []
const skipped = []

for (const doc of metrics) {
  if (doc.error) {
    skipped.push({ ...doc, reason: doc.error })
    continue
  }
  const rel = doc.rel
  let title = doc.title
  if (rel.startsWith('NCCN指南中英文合集/NCCN（英文版）')) {
    skipped.push({ ...doc, reason: '英文 2024.04（范围外）' })
    continue
  }
  if (rel.includes('患者指南')) {
    skipped.push({ ...doc, reason: '患者指南（范围外）' })
    continue
  }
  if (rel.includes('教材') || rel.startsWith('4.放射治疗淋巴结') || rel.startsWith('肿瘤放射治疗学') || rel.startsWith('Gunderson')) {
    skipped.push({ ...doc, reason: '教材/图谱（暂不 OCR）' })
    continue
  }
  if (rel.startsWith('2019-2021肿瘤放疗指南合订本')) {
    continue // handled by the splitter below
  }

  let collection = ''
  let tags = []
  if (rel.startsWith('2026年CSCO指南官方原版/')) {
    collection = 'CSCO2026'
    const disease = title.replace(/^2026版CSCO/, '').replace(/(诊疗|临床实践|临床应用)?指南$/, '')
    tags = ['指南', 'CSCO', '2026', disease, '中文']
  } else if (rel.includes('NCCN（中文版）2024.04更新/')) {
    const category = rel.split('/').find((part) => ['治疗指南', '支持治疗', '特殊人群', '筛查指南'].includes(part)) ?? ''
    collection = 'NCCN2024'
    const year = (/(20\d{2})/.exec(title) ?? [])[1] ?? ''
    const disease = nccnDisease(title)
    tags = ['指南', 'NCCN', year, disease, '中文', category].filter(Boolean)
    title = `${year}版NCCN${disease}指南`
  } else if (rel.startsWith('NCCN指南中英文合集/')) {
    const match = /^（(\d{4})\.V(\d+)）NCCN临床实践指南[：:](.+)$/.exec(title)
    if (!match) {
      skipped.push({ ...doc, reason: '非 2026 中文系列（英文/较早年份）' })
      continue
    }
    collection = 'NCCN2026'
    tags = ['指南', 'NCCN', match[1], match[3], '英文']
    title = `${match[1]}版NCCN${match[3]}指南`
  } else if (rel.startsWith('20年靶区勾画盘点/')) {
    collection = '靶区勾画'
    const disease = title.replace(/^\d+\./, '').replace(/的(放疗|影像|诊治).*$/, '').replace(/[（(][^）)]*[）)]/g, '').replace(/(放疗及)?靶区.*$/, '').replace(/[的及和与]+$/, '').trim() || title
    tags = ['靶区勾画', disease, doc.ocrPages > 0 ? 'OCR' : '文字版']
    title = title.replace(/^\d+\./, '')
  } else if (rel.startsWith('NCCN指南/')) {
    collection = 'NCCN2026'
    tags = ['指南', 'NCCN', '2026', '肺癌筛查', '英文']
  } else if (rel.includes('中国淋巴瘤诊疗指南')) {
    collection = '中国指南2026'
    tags = ['指南', '2026', '淋巴瘤', '中文']
  } else {
    skipped.push({ ...doc, reason: '未归类' })
    continue
  }

  const cleanedPath = join(doc.dir, 'cleaned.md')
  const body = stripHeader(readFileSync(cleanedPath, 'utf8'))
  const { text, dropped } = dropAdPages(body)
  if (text.length < 300) {
    skipped.push({ ...doc, reason: `清洗后正文过短（${text.length} 字）` })
    continue
  }
  rows.push({
    rel,
    collection: `${PREFIX}${collection}`,
    title,
    tags,
    language: doc.language,
    pages: doc.pages,
    ocrPages: doc.ocrPages,
    droppedAdPages: dropped,
    chars: text.length,
    text,
  })
}

// Latest version per (collection, disease)
const groups = new Map()
for (const row of rows) {
  const disease = row.tags[3] ?? row.title
  const key = `${row.collection}\u0000${disease}`
  const current = groups.get(key)
  if (!current || rankOf(row.title)[0] > rankOf(current.title)[0] || (rankOf(row.title)[0] === rankOf(current.title)[0] && rankOf(row.title)[1] > rankOf(current.title)[1])) {
    groups.set(key, row)
  }
}
const picked = [...groups.values()]

// Compendium split by bookmark page ranges.
const compendiumPath = join(CLEANED, '放疗指南2019-2021', '2019-2021肿瘤放疗指南合订本', 'cleaned.md')
if (existsSync(compendiumPath)) {
  const body = stripHeader(readFileSync(compendiumPath, 'utf8'))
  const pageText = new Map()
  for (const part of body.split(/(?=\[Page \d+\])/)) {
    const match = /^\[Page (\d+)\]/.exec(part.trim())
    if (match) pageText.set(Number(match[1]), part.trim().replace(/^\[Page \d+\]\s*/, ''))
  }
  const ranges = JSON.parse(readFileSync('/tmp/hz-kb/compendium-rows.json', 'utf8'))
  for (const range of ranges) {
    const [start, end] = range.pages
    const text = []
    let dropped = 0
    // Ad filtering must be per page: a joined section has no [Page N] markers
    // left, so a page-level split would treat the whole section as one page.
    for (let page = start; page <= end; page++) {
      const pageBody = pageText.get(page)
      if (!pageBody) continue
      if (isAdPage(pageBody)) {
        dropped++
        continue
      }
      text.push(pageBody)
    }
    const cleaned = text.join('\n\n')
    if (cleaned.length < 300) continue
    picked.push({
      rel: `2019-2021肿瘤放疗指南合订本.pdf#${start}-${end}`,
      collection: `${PREFIX}放疗指南2019-2021`,
      title: range.title,
      tags: ['指南', '放疗', range.year, rtDisease(range.title)].filter(Boolean),
      language: '中文',
      pages: end - start + 1,
      ocrPages: 0,
      droppedAdPages: dropped,
      chars: cleaned.length,
      text: cleaned,
    })
  }
}

const byCollection = {}
for (const row of picked) {
  byCollection[row.collection] ??= { docs: 0, chars: 0, ocr: 0, droppedAd: 0 }
  byCollection[row.collection].docs++
  byCollection[row.collection].chars += row.chars
  byCollection[row.collection].ocr += row.ocrPages
  byCollection[row.collection].droppedAd += row.droppedAdPages
}
console.log(`根目录：${root}`)
console.log(`模式：${DRY ? 'dry-run（不写库）' : '写入'}`)
console.log(`入选 ${picked.length} 篇，跳过 ${skipped.length} 篇\n`)
for (const [name, info] of Object.entries(byCollection)) {
  console.log(`${name}: ${info.docs} 篇 · ${info.chars} 字 · OCR ${info.ocr} 页 · 丢广告 ${info.droppedAd} 页`)
}
const reasonCounts = {}
for (const item of skipped) reasonCounts[item.reason] = (reasonCounts[item.reason] ?? 0) + 1
console.log('\n跳过原因：')
for (const [reason, count] of Object.entries(reasonCounts)) console.log(`  ${count}× ${reason}`)

if (option('--json')) {
  writeFileSync(
    option('--json'),
    `${JSON.stringify({ root, dryRun: DRY, picked: picked.map(({ text, ...rest }) => rest), skipped: skipped.map(({ text, ...rest }) => rest) }, null, 2)}\n`,
  )
}

if (!DRY) {
  const store = new KnowledgeStore(settings, null)
  await store.loadSecurity()
  if (store.locked) {
    console.error('知识库已加密锁定：请先解锁')
    process.exit(1)
  }
  await store.init()
  let added = 0
  let deduped = 0
  let failed = 0
  for (const row of picked) {
    try {
      const doc = await store.add({
        text: row.text,
        title: row.title,
        collection: row.collection,
        tags: row.tags,
        source: { type: 'file', name: basename(row.rel) },
      })
      if (doc.deduped) deduped++
      else added++
      console.log(`${doc.deduped ? '存在' : '新增'} ${row.collection} · ${row.title} · ${doc.id}`)
    } catch (error) {
      failed++
      console.log(`FAIL ${row.collection} · ${row.title} · ${error instanceof Error ? error.message : error}`)
    }
  }
  console.log(`\n完成：新增 ${added}，已存在 ${deduped}，失败 ${failed}`)
  if (failed > 0) process.exitCode = 1
}
