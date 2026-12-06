#!/usr/bin/env node
/**
 * PDF extraction diagnostics.
 *
 * Prints the structure of each page's /Contents and the decode status of every
 * content stream, without printing the document text by default. Use it when a
 * PDF imports as a cover-only document, or when FlateDecode fails.
 *
 *   node tools/pdf-debug.mjs <file.pdf>
 *   node tools/pdf-debug.mjs <file.pdf> --json --out report.json
 *   node tools/pdf-debug.mjs <file.pdf> --max-pages 50
 *
 * --text includes the extracted text in the JSON output (copyright caution).
 */
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { extractPdf } from '../src/extract_pdf.js'

function parseArgs(args) {
  const options = { file: '', json: false, out: '', maxPages: 0, text: false }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--json') options.json = true
    else if (arg === '--text') options.text = true
    else if (arg === '--out') options.out = args[++index] ?? ''
    else if (arg === '--max-pages') options.maxPages = Number(args[++index]) || 0
    else if (!arg.startsWith('--')) options.file = arg
  }
  return options
}

function lineForItem(item) {
  const parts = [
    `[${item.index}]`,
    item.obj === undefined ? '' : `obj=${item.obj}`,
    `resolved=${item.resolved}`,
    item.filters?.length ? `filters=${item.filters.join('+')}` : '',
    item.lengthRaw !== undefined ? `length=${item.lengthRaw}` : '',
    item.lengthResolved !== undefined && item.lengthResolved !== null ? `resolvedLength=${item.lengthResolved}` : '',
    item.start !== undefined ? `start=${item.start}` : '',
    item.byteLength !== undefined ? `bytes=${item.byteLength}` : '',
    item.head ? `head=${item.head}` : '',
    item.decode ? `decode=${item.decode}` : '',
    item.decodedBytes !== undefined ? `out=${item.decodedBytes}` : '',
  ]
  return parts.filter(Boolean).join(' · ')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.file === '') {
    console.error('用法：node tools/pdf-debug.mjs <file.pdf> [--json] [--out report.json] [--max-pages N] [--text]')
    process.exitCode = 2
    return
  }
  const buffer = await readFile(options.file)
  const info = await stat(options.file)
  const result = extractPdf(buffer, {
    ...(options.maxPages > 0 ? { maxPages: options.maxPages } : {}),
    diagnostics: true,
  })
  const summary = {
    file: options.file,
    name: basename(options.file),
    bytes: info.size,
    pages: result.pages,
    ok: result.ok,
    failed: result.failed === true,
    error: result.error ?? '',
    chars: String(result.text ?? '').trim().length,
    contentStreams: result.contentStreams ?? 0,
    contentStreamFailures: result.contentStreamFailures ?? 0,
    warnings: result.warnings ?? [],
  }
  const diagnostics = result.diagnostics ?? []

  if (options.json) {
    const payload = { summary, diagnostics }
    if (options.text) payload.text = result.text
    const text = `${JSON.stringify(payload, null, 2)}\n`
    if (options.out !== '') {
      await writeFile(options.out, text)
      console.log(`report: ${options.out}`)
    } else {
      process.stdout.write(text)
    }
    return
  }

  console.log(`file      : ${summary.file}`)
  console.log(`bytes     : ${summary.bytes}`)
  console.log(`pages     : ${summary.pages}`)
  console.log(`chars     : ${summary.chars}`)
  console.log(`ok        : ${summary.ok}${summary.failed ? ' (failed body)' : ''}`)
  if (summary.error) console.log(`error     : ${summary.error}`)
  console.log(`streams   : ${summary.contentStreams} · failed ${summary.contentStreamFailures}`)
  console.log(`warnings  : ${summary.warnings.length}`)
  for (const warning of summary.warnings.slice(0, 20)) console.log(`  ! ${warning}`)
  if (summary.warnings.length > 20) console.log(`  … ${summary.warnings.length - 20} more`)

  for (const page of diagnostics) {
    const contents = page.contents
    console.log(
      `\npage ${page.page}: contents=${contents?.contentsType ?? '-'} · text=${page.textChars}` +
        (contents?.items?.length ? ` · items=${contents.items.length}` : ''),
    )
    for (const item of contents?.items ?? []) console.log(`  ${lineForItem(item)}`)
    for (const warning of page.warnings ?? []) console.log(`  ! ${warning}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
