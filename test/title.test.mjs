/**
 * Document-title fallback.
 *
 * Publisher PDFs often carry a generic /Title (CSCO guides all say
 * "中国临床肿瘤学会（CSCO）"), which makes citations indistinguishable. The
 * importer must keep a specific title and fall back to the file name otherwise.
 *   node test/title.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'
import { documentTitleOrFileName, isGenericDocumentTitle } from '../src/extract_binary.js'
import { parseGuidelineFile } from '../tools/guideline-name.mjs'

/** Minimal one-page PDF with a caller-supplied /Info title. */
function pdfWithInfoTitle(title) {
  const content = 'BT\n/F1 12 Tf\n72 720 Td\n(GUIDE TEXT) Tj\nET\n'
  // PDF text strings with non-ASCII content are UTF-16BE with a BOM, as the
  // real publisher files are; a latin1 literal would be mojibake.
  const utf16be = Buffer.from(`﻿${title}`, 'utf16le')
  utf16be.swap16()
  const titleHex = utf16be.toString('hex').toUpperCase()
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Info 6 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    `<< /Title <${titleHex}> /Producer (fixture) >>`,
  ]
  let out = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((body, index) => {
    offsets.push(out.length)
    out += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefAt = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-title-test-'))
  process.env.DSH_HOME = home
  const root = join(home, 'kb')
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }

  try {
    /* --------------------------------------------------------- helpers ---- */
    assert.equal(isGenericDocumentTitle('中国临床肿瘤学会（CSCO）'), true)
    assert.equal(isGenericDocumentTitle('中国临床肿瘤学会'), true)
    assert.equal(isGenericDocumentTitle('CSCO'), true)
    assert.equal(isGenericDocumentTitle(''), true)
    assert.equal(isGenericDocumentTitle('2026版CSCO结直肠癌诊疗指南'), false)
    ok('isGenericDocumentTitle：通用标题识别')

    assert.equal(
      documentTitleOrFileName('中国临床肿瘤学会（CSCO）', '2026版CSCO结直肠癌诊疗指南.pdf'),
      '2026版CSCO结直肠癌诊疗指南',
    )
    assert.equal(documentTitleOrFileName('结直肠癌诊疗指南', '2026版CSCO结直肠癌诊疗指南.pdf'), '结直肠癌诊疗指南')
    ok('documentTitleOrFileName：保留具体标题、通用标题用文件名')

    const crc = parseGuidelineFile('2026版CSCO结直肠癌诊疗指南.pdf')
    assert.equal(crc.year, '2026')
    assert.equal(crc.society, 'CSCO')
    assert.equal(crc.disease, '结直肠癌')
    assert.deepEqual(crc.tags, ['指南', 'CSCO', '2026', '结直肠癌'])
    assert.equal(parseGuidelineFile('2026版CSCO免疫检查点抑制剂临床应用指南.pdf').disease, '免疫检查点抑制剂')
    assert.equal(parseGuidelineFile('2025版NCCN非小细胞肺癌指南.pdf').society, 'NCCN')
    ok('parseGuidelineFile：年份/学会/病种/标签')

    /* ------------------------------------------------------ integration ---- */
    const store = new KnowledgeStore(normalizeSettings({ rootDir: root, vectorDim: 64 }), null)
    await store.loadSecurity()
    await store.init()

    const genericPath = join(home, '2026版CSCO结直肠癌诊疗指南.pdf')
    await writeFile(genericPath, pdfWithInfoTitle('中国临床肿瘤学会（CSCO）'))
    const extracted = await store.extractDocumentBody(genericPath, '2026版CSCO结直肠癌诊疗指南.pdf')
    assert.equal(extracted.title, '2026版CSCO结直肠癌诊疗指南')
    assert.match(extracted.body, /^# 2026版CSCO结直肠癌诊疗指南/)
    ok('入库：通用 /Title 回退到文件名')

    const specificPath = join(home, 'generic-file-name.pdf')
    await writeFile(specificPath, pdfWithInfoTitle('结直肠癌诊疗指南'))
    const kept = await store.extractDocumentBody(specificPath, 'generic-file-name.pdf')
    assert.equal(kept.title, '结直肠癌诊疗指南')
    ok('入库：具体标题保持原样')

    console.log(`\ntitle: ${passed} passed, 0 failed`)
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
