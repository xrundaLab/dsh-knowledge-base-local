#!/usr/bin/env node
/**
 * Build the structured table compendium from the hybrid extraction JSONL and
 * import it into the knowledge base.
 *
 *   node tools/build-table-doc.mjs [--jsonl /tmp/hz-kb/books/tables-captions.jsonl]
 *     [--out /tmp/hz-kb/books/gunderson-tables.md] [--import]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 ? args[index + 1] : fallback
}
const JSONL = option('--jsonl', '/tmp/hz-kb/books/tables-captions.jsonl')
const OUT = option('--out', '/tmp/hz-kb/books/gunderson-tables.md')
const TITLE = option('--title', 'Gunderson & Tepper 临床放射肿瘤学（第 5 版）· 表格集')
const COLLECTION = option('--collection', '指南-清洗版-教材')
const SOURCE = option('--source', 'Gunderson & Tepper临床放射肿瘤学 原书第5版_15284754.pdf')

if (!existsSync(JSONL)) {
  console.error(`缺少 ${JSONL}`)
  process.exit(2)
}

const records = []
for (const line of readFileSync(JSONL, 'utf8').split('\n')) {
  if (line.trim() === '') continue
  try {
    const row = JSON.parse(line)
    for (const table of row.tables ?? []) {
      if (!table.markdown || table.fill < 0.6) continue
      records.push({ page: row.page, ...table })
    }
  } catch {
    /* skip malformed line */
  }
}
records.sort((a, b) => a.page - b.page || (a.tableIndex ?? 0) - (b.tableIndex ?? 0))

const sections = records.map((table) => {
  const caption = String(table.caption ?? '').trim() || `第 ${table.page} 页表格`
  return `## ${caption}\n\n> 原书第 ${table.page} 页 · 自动重建（单元格填充率 ${Math.round(table.fill * 100)}%）\n\n${table.markdown}`
})

const body = [
  `# ${TITLE}`,
  '',
  '> 本表格集由 img2table 版面切分 + macOS Vision 单元格识别自动生成。合并单元格、多级表头和医学符号可能不完整；药物剂量、分期与推荐级别请回查原书。',
  `> 来源：${SOURCE} · 表格 ${records.length} 张`,
  '',
  ...sections,
  '',
].join('\n\n')

writeFileSync(OUT, `${body}\n`)
const byFill = records.reduce(
  (acc, table) => {
    if (table.fill >= 0.8) acc.high++
    else if (table.fill >= 0.5) acc.mid++
    else acc.low++
    return acc
  },
  { high: 0, mid: 0, low: 0 },
)
console.log(`表格 ${records.length} 张 · 填充率 高 ${byFill.high} / 中 ${byFill.mid} / 低 ${byFill.low}`)
console.log(`written: ${OUT} · ${body.length} 字`)

if (args.includes('--import')) {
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
    tags: ['教材', '放射肿瘤学', '表格', 'OCR'],
    source: { type: 'file', name: 'Gunderson & Tepper临床放射肿瘤学  原书第5版_15284754.pdf' },
  })
  console.log(`${doc.deduped ? '已存在' : '新增'} ${COLLECTION} · ${TITLE} · ${doc.id}`)
}
