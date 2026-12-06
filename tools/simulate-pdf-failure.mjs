#!/usr/bin/env node
/**
 * Generate local PDFs that exercise the failure paths — no NCCN file needed.
 *
 *   node tools/simulate-pdf-failure.mjs
 *   node tools/simulate-pdf-failure.mjs --out /tmp/my-pdf-sim
 *
 * Outputs:
 *   array-ok.pdf        /Contents array, two valid FlateDecode streams
 *   array-partial.pdf   one valid stream + one corrupt stream
 *   ref-array.pdf       /Contents is an indirect reference to an array
 *   indirect-length.pdf a stream whose /Length is an indirect object
 *   cover-only.pdf      cover text + five pages of corrupt content streams
 *                       (must be marked as an extraction failure)
 *
 * Then run:
 *   node tools/pdf-debug.mjs <out>/cover-only.pdf
 *   node kb.mjs --root /tmp/dsh-kb-pdf-sim-kb import <out>/cover-only.pdf \
 *     --collection sim --tags sim --json
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

function streamData(text, corrupt) {
  const raw = Buffer.from(`BT\n/F1 12 Tf\n72 720 Td\n(${text}) Tj\nET\n`, 'latin1')
  return corrupt ? Buffer.from('this is not a zlib stream') : deflateSync(raw)
}

function buildPdf(pages) {
  const objects = new Map()
  const pagePlans = []
  let next = 3 + pages.length
  const contents = []
  const arrays = []
  const lengths = []

  for (let index = 0; index < pages.length; index++) {
    const pageNum = 3 + index
    const spec = pages[index]
    const refs = []
    for (const content of spec.contents) {
      const streamNum = next++
      let lengthNum = null
      if (content.indirectLength) lengthNum = next++
      contents.push({ num: streamNum, text: content.text, corrupt: content.corrupt === true, lengthNum })
      if (lengthNum !== null) lengths.push(lengthNum)
      refs.push(`${streamNum} 0 R`)
    }
    let contentsRef
    if (spec.array === 'ref') {
      const arrayNum = next++
      arrays.push({ num: arrayNum, refs })
      contentsRef = `${arrayNum} 0 R`
    } else if (spec.array === 'direct') {
      contentsRef = `[${refs.join(' ')}]`
    } else {
      contentsRef = refs[0]
    }
    pagePlans.push({ num: pageNum, contentsRef })
  }
  const fontNum = next++

  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>')
  objects.set(2, `<< /Type /Pages /Kids [${pagePlans.map((page) => `${page.num} 0 R`).join(' ')}] /Count ${pagePlans.length} >>`)
  for (const page of pagePlans) {
    objects.set(
      page.num,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontNum} 0 R >> >> /Contents ${page.contentsRef} >>`,
    )
  }
  for (const content of contents) {
    const data = streamData(content.text, content.corrupt)
    const lengthRef = content.lengthNum === null ? String(data.length) : `${content.lengthNum} 0 R`
    const body = Buffer.concat([
      Buffer.from(`<< /Length ${lengthRef} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
      data,
      Buffer.from('\nendstream', 'latin1'),
    ])
    objects.set(content.num, body)
    if (content.lengthNum !== null) objects.set(content.lengthNum, String(data.length))
  }
  for (const array of arrays) objects.set(array.num, `[${array.refs.join(' ')}]`)
  objects.set(fontNum, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  let out = Buffer.from('%PDF-1.4\n', 'latin1')
  const offsets = []
  for (let num = 1; num <= fontNum; num++) {
    const body = objects.get(num)
    if (body === undefined) throw new Error(`missing object ${num}`)
    offsets[num] = out.length
    out = Buffer.concat([
      out,
      Buffer.from(`${num} 0 obj\n`, 'latin1'),
      Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'),
      Buffer.from('\nendobj\n', 'latin1'),
    ])
  }
  const xrefAt = out.length
  let xref = `xref\n0 ${fontNum + 1}\n0000000000 65535 f \n`
  for (let num = 1; num <= fontNum; num++) xref += `${String(offsets[num]).padStart(10, '0')} 00000 n \n`
  out = Buffer.concat([out, Buffer.from(xref, 'latin1')])
  out = Buffer.concat([
    out,
    Buffer.from(`trailer\n<< /Size ${fontNum + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`, 'latin1'),
  ])
  return out
}

function parseArgs(args) {
  let out = ''
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--out') out = args[++index] ?? ''
    else if (!args[index].startsWith('--') && out === '') out = args[index]
  }
  return { out: out || join(tmpdir(), 'dsh-kb-pdf-sim') }
}

async function main() {
  const { out } = parseArgs(process.argv.slice(2))
  await mkdir(out, { recursive: true })
  const files = {
    'array-ok.pdf': buildPdf([
      { array: 'direct', contents: [{ text: 'ARRAY FIRST' }, { text: 'ARRAY SECOND' }] },
    ]),
    'array-partial.pdf': buildPdf([
      { array: 'direct', contents: [{ text: 'GOOD ARRAY STREAM' }, { text: 'BROKEN ARRAY STREAM', corrupt: true }] },
    ]),
    'ref-array.pdf': buildPdf([
      { array: 'ref', contents: [{ text: 'REF ARRAY ONE' }, { text: 'REF ARRAY TWO' }] },
    ]),
    'indirect-length.pdf': buildPdf([
      { contents: [{ text: 'INDIRECT LENGTH TEXT', indirectLength: true }] },
    ]),
    'cover-only.pdf': buildPdf([
      { contents: [{ text: 'COVER TEXT' }] },
      ...Array.from({ length: 5 }, (_, index) => ({ contents: [{ text: `BROKEN PAGE ${index + 1}`, corrupt: true }] })),
    ]),
  }

  for (const [name, buffer] of Object.entries(files)) {
    await writeFile(join(out, name), buffer)
  }
  console.log(` Generated in ${out}\n`)
  for (const name of Object.keys(files)) console.log(`  ${join(out, name)}`)
  console.log(`
Next:
  node tools/pdf-debug.mjs "${join(out, 'array-ok.pdf')}"
  node tools/pdf-debug.mjs "${join(out, 'array-partial.pdf')}"
  node tools/pdf-debug.mjs "${join(out, 'cover-only.pdf')}"
  node tools/pdf-debug.mjs "${join(out, 'cover-only.pdf')}" --json --out "${join(out, 'cover-only-report.json')}"

  # Import the failed one into a throwaway knowledge base (see status/extract.failed):
  node kb.mjs --root "${join(out, 'kb')}" import "${join(out, 'cover-only.pdf')}" --collection sim --tags sim --json
  node kb.mjs --root "${join(out, 'kb')}" status
`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
