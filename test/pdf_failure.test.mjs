/**
 * PDF content-stream failure handling + diagnostics.
 *
 * Covers /Contents arrays, a single corrupt FlateDecode stream, a cover-only
 * document that must be marked failed, and the diagnostics payload used by
 * tools/pdf-debug.mjs. Synthetic PDFs only.
 *   node test/pdf_failure.test.mjs
 */
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extractPdf } from '../src/extract_pdf.js'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'

function streamBody(text, { corrupt = false } = {}) {
  const raw = Buffer.from(`BT\n/F1 12 Tf\n72 720 Td\n(${text}) Tj\nET\n`, 'latin1')
  const data = corrupt ? Buffer.from('this is not a zlib stream') : deflateSync(raw)
  const dict = `<< /Length ${data.length} /Filter /FlateDecode >>`
  return Buffer.concat([Buffer.from(`${dict}\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')])
}

/**
 * Build a PDF with one page per spec:
 *   { contents: [{ text, corrupt? }], array?: boolean }
 * The font is shared; page /Contents is either a single ref or a direct array.
 */
function buildPdf(pages) {
  const pageCount = pages.length
  const totalContents = pages.reduce((sum, page) => sum + page.contents.length, 0)
  const firstContent = 3 + pageCount
  const fontNum = firstContent + totalContents
  const objects = new Map()
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>')
  const pageRefs = []
  let contentNum = firstContent
  let pageNum = 3
  for (const page of pages) {
    const refs = []
    for (const content of page.contents) {
      objects.set(contentNum, streamBody(content.text, content))
      refs.push(`${contentNum} 0 R`)
      contentNum++
    }
    const contents = page.array ? `[${refs.join(' ')}]` : refs[0]
    pageRefs.push(`${pageNum} 0 R`)
    objects.set(
      pageNum,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${contents} >>`,
    )
    pageNum++
  }
  objects.set(2, `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageCount} >>`)
  objects.set(fontNum, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  let out = Buffer.from('%PDF-1.4\n', 'latin1')
  const offsets = []
  const max = fontNum
  for (let num = 1; num <= max; num++) {
    const body = objects.get(num)
    if (body === undefined) throw new Error(`missing object ${num}`)
    offsets[num] = out.length
    out = Buffer.concat([out, Buffer.from(`${num} 0 obj\n`, 'latin1'), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n', 'latin1')])
  }
  const xrefAt = out.length
  let xref = `xref\n0 ${max + 1}\n0000000000 65535 f \n`
  for (let num = 1; num <= max; num++) xref += `${String(offsets[num]).padStart(10, '0')} 00000 n \n`
  out = Buffer.concat([out, Buffer.from(xref, 'latin1')])
  out = Buffer.concat([out, Buffer.from(`trailer\n<< /Size ${max + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`, 'latin1')])
  return out
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-pdf-failure-'))
  process.env.DSH_HOME = home
  const root = join(home, 'kb')
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }

  try {
    /* ------------------------------------------------ array of two streams -- */
    const arrayPdf = buildPdf([
      { array: true, contents: [{ text: 'FIRST PART' }, { text: 'SECOND PART' }] },
    ])
    const arrayResult = extractPdf(arrayPdf, { diagnostics: true })
    assert.equal(arrayResult.ok, true)
    assert.match(arrayResult.text, /FIRST PART/)
    assert.match(arrayResult.text, /SECOND PART/)
    assert.equal(arrayResult.contentStreams, 2)
    assert.equal(arrayResult.contentStreamFailures, 0)
    assert.equal(arrayResult.diagnostics[0].contents.contentsType, 'array')
    assert.deepEqual(arrayResult.diagnostics[0].contents.items.map((item) => item.decode), ['ok', 'ok'])
    ok('/Contents 数组：按顺序拼接，两段都在')

    /* ------------------------------------------------ one corrupt stream --- */
    const partialPdf = buildPdf([
      { array: true, contents: [{ text: 'GOOD STREAM' }, { text: 'BROKEN STREAM', corrupt: true }] },
    ])
    const partial = extractPdf(partialPdf, { diagnostics: true })
    assert.equal(partial.ok, true)
    assert.match(partial.text, /GOOD STREAM/)
    assert.doesNotMatch(partial.text, /BROKEN STREAM/)
    assert.equal(partial.contentStreamFailures, 1)
    assert.ok(partial.warnings.some((warning) => warning.includes('解码失败')))
    assert.deepEqual(partial.diagnostics[0].contents.items.map((item) => item.decode), ['ok', 'failed'])
    ok('单流损坏：其余正文保留，warning 只针对坏流')

    /* ------------------------------------- cover-only document must fail --- */
    const failedPages = [{ contents: [{ text: 'COVER TEXT' }] }]
    for (let index = 0; index < 5; index++) failedPages.push({ contents: [{ text: `BROKEN ${index}`, corrupt: true }] })
    const failedPdf = buildPdf(failedPages)
    const failed = extractPdf(failedPdf, { diagnostics: true })
    assert.equal(failed.ok, false)
    assert.equal(failed.failed, true)
    assert.match(failed.error, /正文抽取失败/)
    assert.equal(failed.contentStreamFailures, 5)
    assert.equal(failed.diagnostics.length, 6)
    ok('封面 + 全部正文流损坏：显式标记抽取失败')

    /* ------------------------------------------------ store marks failure --- */
    const store = new KnowledgeStore(normalizeSettings({ rootDir: root, vectorDim: 64 }), null)
    await store.loadSecurity()
    await store.init()
    const path = join(home, '2026版NCCN测试指南.pdf')
    await writeFile(path, failedPdf)
    const doc = await store.add({ filePath: path, collection: 'test' })
    assert.equal(doc.extract?.failed, true)
    assert.match(doc.extract?.error ?? '', /正文抽取失败/)
    const read = await store.read({ id: doc.id })
    assert.doesNotMatch(read.content, /COVER TEXT/)
    ok('store：失败 PDF 不把封面当正常正文')

    /* ---------------------------------------------------- normal regression -- */
    const normal = buildPdf([{ contents: [{ text: 'NORMAL PAGE' }] }])
    const normalResult = extractPdf(normal)
    assert.equal(normalResult.ok, true)
    assert.match(normalResult.text, /NORMAL PAGE/)
    assert.equal(normalResult.failed, undefined)
    ok('普通 PDF 行为不变')

    console.log(`\npdf-failure: ${passed} passed, 0 failed`)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
