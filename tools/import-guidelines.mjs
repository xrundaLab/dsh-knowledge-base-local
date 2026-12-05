#!/usr/bin/env node
/**
 * Import a folder of guideline PDFs into the configured knowledge base.
 *
 * Each file gets its title and tags from its name, so citations identify the
 * guideline and `kb_search { tags: "结直肠癌" }` can filter by disease:
 *
 *  2026版CSCO结直肠癌诊疗指南.pdf
 *    title: 2026版CSCO结直肠癌诊疗指南
 *    tags:  指南, CSCO, 2026, 结直肠癌
 *
 * Usage:
 *   DSH_HOME=~/.xruns-harness/default node tools/import-guidelines.mjs \
 *     "/path/to/2026年CSCO指南官方原版" --collection CSCO2026 --dry-run
 *   # then drop --dry-run to import
 *
 * Options:
 *   --collection <name>  target collection (required)
 *   --dry-run            print the plan and extraction status, write nothing
 *   --home <dir>         DSH_HOME to read settings.json from
 *   --root <dir>         override the knowledge root instead of settings
 *   --no-copy            do not keep a copy of the original PDFs
 *   --json <file>        write a JSON report
 *
 * Import into a NEW collection when the old documents have generic titles:
 * store.add dedupes by content hash within a collection and will not rewrite
 * an existing document's title or tags.
 */
import { readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { KnowledgeStore } from '../src/store.js'
import { loadSettings, normalizeSettings } from '../src/settings.js'
import { settingsFilePath } from '../src/util.js'
import { extractDocumentText } from '../src/extract_binary.js'
import { parseGuidelineFile } from './guideline-name.mjs'

function parseArgs(args) {
  const options = { dir: '', collection: '', home: '', root: '', dryRun: false, copy: true, json: '' }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--collection') options.collection = args[++index] ?? ''
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--home') options.home = args[++index] ?? ''
    else if (arg === '--root') options.root = args[++index] ?? ''
    else if (arg === '--no-copy') options.copy = false
    else if (arg === '--json') options.json = args[++index] ?? ''
    else if (!arg.startsWith('--')) options.dir = arg
  }
  return options
}

function expandHome(value) {
  return String(value ?? '').replace(/^~(?=$|[\\/])/, process.env.HOME ?? '')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.dir === '' || options.collection === '') {
    console.error('用法：node tools/import-guidelines.mjs <PDF 目录> --collection <集合名> [--dry-run] [--home <DSH_HOME>] [--root <知识库根目录>] [--no-copy] [--json <报告>]')
    process.exitCode = 2
    return
  }
  if (options.home !== '') process.env.DSH_HOME = expandHome(options.home)

  let settings = await loadSettings()
  if (options.root !== '') settings = normalizeSettings({ ...settings, rootDir: resolve(expandHome(options.root)) })
  const root = settings.rootDir
  if (!root) {
    console.error(`知识库根目录尚未配置。请先运行 DSH 设置 → 知识库指定目录，或用 --root 指定。settings: ${settingsFilePath()}`)
    process.exitCode = 2
    return
  }

  const dir = resolve(expandHome(options.dir))
  const files = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.pdf')).sort()
  if (files.length === 0) {
    console.error(`目录里没有 PDF：${dir}`)
    process.exitCode = 2
    return
  }

  console.log(`settings : ${settingsFilePath()}`)
  console.log(`root     : ${root}`)
  console.log(`directory: ${dir}`)
  console.log(`collection: ${options.collection}`)
  console.log(`files    : ${files.length}${options.dryRun ? ' · dry-run' : ''}\n`)

  const store = new KnowledgeStore(settings, null)
  await store.loadSecurity()
  if (store.locked) {
    console.error('知识库已加密锁定：请先在 DSH 设置 → 知识库 → 安全 解锁，或设置 DSH_KB_PASSPHRASE。')
    process.exitCode = 1
    return
  }
  if (!options.dryRun) await store.init()

  const rows = []
  let added = 0
  let deduped = 0
  let failed = 0
  try {
    for (const file of files) {
      const parsed = parseGuidelineFile(file)
      const path = join(dir, file)
      const row = { file, title: parsed.base, tags: parsed.tags, collection: options.collection }
      if (options.dryRun) {
        const extracted = await extractDocumentText(path, { maxBytes: settings.import?.maxFileBytes ?? 8 * 1024 * 1024 })
        row.pages = extracted.pages ?? 0
        row.chars = String(extracted.text ?? '').length
        row.error = extracted.error ?? ''
        row.ok = extracted.ok && row.chars > 0
      } else {
        try {
          const doc = await store.add({
            filePath: path,
            title: parsed.base,
            collection: options.collection,
            tags: parsed.tags,
            keepFile: options.copy && settings.import?.copyFiles !== false,
          })
          row.id = doc.id
          row.deduped = Boolean(doc.deduped)
          if (doc.deduped) deduped++
          else added++
        } catch (error) {
          row.error = error instanceof Error ? error.message : String(error)
          failed++
        }
      }
      rows.push(row)
      const status = options.dryRun
        ? row.ok
          ? `ok · ${row.pages} 页 · ${row.chars} 字`
          : `失败 · ${row.error}`
        : row.error
          ? `失败 · ${row.error}`
          : row.deduped
            ? `已存在 · ${row.id}`
            : `新增 · ${row.id}`
      console.log(`- ${file}\n  title: ${row.title}\n  tags: ${row.tags.join(', ')}\n  ${status}`)
    }
  } finally {
    if (options.json !== '') {
      await writeFile(
        options.json,
        `${JSON.stringify({ settings: settingsFilePath(), root, directory: dir, collection: options.collection, dryRun: options.dryRun, rows }, null, 2)}\n`,
      )
      console.log(`\nreport: ${options.json}`)
    }
    console.log(
      options.dryRun
        ? `\n计划导入 ${files.length} 份；去掉 --dry-run 才会写入。`
        : `\n完成：新增 ${added}，已存在 ${deduped}，失败 ${failed}，共 ${files.length}。`,
    )
    if (!options.dryRun && deduped > 0) {
      console.log('注意：已有文档不会被改写标题/标签；请导入到新集合（或先删除旧文档）以应用文件名标题。')
    }
  }
  if (failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
