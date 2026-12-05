#!/usr/bin/env node
/**
 * Guideline retrieval self-check.
 *
 * Ingests a directory of text-layer guideline PDFs into a throwaway knowledge
 * base, then runs the question set in tools/guideline-questions.json twice:
 *
 *   global  — one collection, no filter (shows cross-disease noise)
 *   tagged  — the question's disease tag as an all-match filter
 *
 * The metric is document-level hit@1 / hit@5 (did the expected guideline
 * appear at all), not snippet relevance. It is a floor, not an accuracy score.
 *
 *   node tools/eval-guidelines.mjs /path/to/pdfs [--limit 5] [--json out.json]
 *
 * The directory is never modified; DSH_HOME and the corpus live in temp dirs.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'

function parseArgs(args) {
  let dir = ''
  let limit = 5
  let jsonOut = ''
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--limit') {
      limit = Math.max(1, Number(args[++index]) || 5)
    } else if (arg === '--json') {
      jsonOut = args[++index] ?? ''
    } else if (!arg.startsWith('--')) {
      dir = arg
    }
  }
  return { dir, limit, jsonOut }
}

/** The disease tag a guideline file name implies, e.g. 2026版CSCO胃癌诊疗指南.pdf → 胃癌. */
export function tagFromFile(fileName) {
  let base = String(fileName ?? '').replace(/\.pdf$/i, '').replace(/^2026版CSCO/i, '').trim()
  base = base.replace(/(临床应用指南|临床实践指南|诊疗指南|指南)$/, '').trim()
  return base
}

function pct(value, total) {
  return total === 0 ? '0.0%' : `${((value / total) * 100).toFixed(1)}%`
}

async function main() {
  const { dir, limit, jsonOut } = parseArgs(process.argv.slice(2))
  if (!dir) {
    console.error('用法：node tools/eval-guidelines.mjs <PDF 目录> [--limit 5] [--json out.json]')
    process.exitCode = 2
    return
  }

  const questions = JSON.parse(await readFile(fileURLToPath(new URL('./guideline-questions.json', import.meta.url)), 'utf8'))
  const files = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.pdf')).sort()
  if (files.length === 0) {
    console.error(`目录里没有 PDF：${dir}`)
    process.exitCode = 2
    return
  }

  const home = await mkdtemp(join(tmpdir(), 'kb-guideline-eval-'))
  process.env.DSH_HOME = home
  const root = join(home, 'kb')
  const store = new KnowledgeStore(normalizeSettings({ rootDir: root, chunkSize: 1200, chunkOverlap: 160, vectorDim: 1024 }), null)
  await store.loadSecurity()
  await store.init()

  try {
    for (const file of files) {
      const tag = tagFromFile(file)
      const result = await store.add({
        filePath: join(dir, file),
        collection: 'CSCO2026',
        tags: ['指南', 'CSCO', '2026', tag],
      })
      console.log(`ingest ${file} → ${result.id}${result.deduped ? ' (deduped)' : ''} · tag=${tag}`)
    }
    const status = await store.status()
    console.log(`\ncorpus: ${status.docs} docs / ${status.chunks} chunks · questions: ${questions.length} · limit: ${limit}\n`)

    const rows = []
    for (const question of questions) {
      const global = await store.search({ query: question.query, limit })
      const tagged = await store.search({ query: question.query, tags: question.tag, limit })
      const hit = (result) => result.results.findIndex((item) => (item.tags ?? []).includes(question.tag))
      const globalAt = hit(global)
      const taggedAt = hit(tagged)
      rows.push({
        id: question.id,
        tag: question.tag,
        query: question.query,
        globalTop: global.results[0]?.title ?? '',
        globalHit1: globalAt === 0,
        globalHit5: globalAt >= 0,
        taggedTop: tagged.results[0]?.title ?? '',
        taggedHit1: taggedAt === 0,
        taggedHit5: taggedAt >= 0,
      })
    }

    const table = rows.map((row) => ({
      id: row.id,
      tag: row.tag,
      'global@1': row.globalHit1 ? '✓' : '·',
      'global@5': row.globalHit5 ? '✓' : '·',
      'tagged@1': row.taggedHit1 ? '✓' : '·',
      'tagged@5': row.taggedHit5 ? '✓' : '·',
      top: row.taggedTop || row.globalTop,
    }))
    console.table(table)

    const total = rows.length
    const summary = {
      questions: total,
      globalHit1: pct(rows.filter((row) => row.globalHit1).length, total),
      globalHit5: pct(rows.filter((row) => row.globalHit5).length, total),
      taggedHit1: pct(rows.filter((row) => row.taggedHit1).length, total),
      taggedHit5: pct(rows.filter((row) => row.taggedHit5).length, total),
    }
    console.log('\nsummary:', summary)

    if (jsonOut) {
      await writeFile(jsonOut, `${JSON.stringify({ directory: dir, files, limit, summary, rows }, null, 2)}\n`)
      console.log(`report: ${jsonOut}`)
    }
  } finally {
    await rm(home, { recursive: true, force: true }).catch(() => {})
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
