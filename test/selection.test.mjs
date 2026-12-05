/**
 * Per-conversation collection scope + text-only ingestion guard.
 *
 * Covers the SessionScopes store, the /kb-api selection routes, the
 * kb_search / kb_list scope wrapper, multi-collection store filters, and the
 * refusal of image files / scanned PDFs. Temp DSH_HOME and knowledge root only.
 *   node test/selection.test.mjs
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'
import { SessionScopes, selectionFilePath } from '../src/selection.js'
import { createToolDefinitions } from '../src/tools.js'
import { createApiHandler } from '../src/api.js'

/** A one-page PDF whose content stream draws nothing: no text to extract. */
function scannedPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
    '<< /Length 3 >>\nstream\nq Q\nendstream',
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
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-scope-test-'))
  process.env.DSH_HOME = home
  const root = join(home, 'kb')
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }
  let server = null

  try {
    /* ---------------------------------------------------------- scopes ---- */
    const scopes = new SessionScopes()
    await scopes.load()
    assert.deepEqual(scopes.collectionsFor('session-1'), [])
    ok('SessionScopes：空文件 → 无范围')

    assert.deepEqual(await scopes.set('session-1', [' alpha ', 'alpha', '', 3, 'beta']), ['alpha', 'beta'])
    assert.deepEqual(scopes.collectionsFor('session-1'), ['alpha', 'beta'])
    const persisted = JSON.parse(await readFile(selectionFilePath(), 'utf8'))
    assert.deepEqual(persisted.sessions['session-1'].collections, ['alpha', 'beta'])
    ok('SessionScopes：清洗 + 持久化')

    const reloaded = new SessionScopes()
    await reloaded.load()
    assert.deepEqual(reloaded.collectionsFor('session-1'), ['alpha', 'beta'])
    assert.deepEqual(await reloaded.set('session-1', []), [])
    assert.deepEqual(reloaded.collectionsFor('session-1'), [])
    ok('SessionScopes：重载 + 清空删除记录')

    await assert.rejects(() => reloaded.set('../etc/passwd', ['alpha']), /invalid session id/)
    ok('SessionScopes：拒绝非法 SessionId')

    await writeFile(
      selectionFilePath(),
      JSON.stringify({
        version: 1,
        sessions: {
          'old-session': { collections: ['alpha'], updatedAt: '2000-01-01T00:00:00.000Z' },
          'new-session': { collections: ['beta'], updatedAt: new Date().toISOString() },
        },
      }),
    )
    const pruned = new SessionScopes()
    await pruned.load()
    assert.deepEqual(pruned.collectionsFor('old-session'), [])
    assert.deepEqual(pruned.collectionsFor('new-session'), ['beta'])
    ok('SessionScopes：过期记录被清理')

    /* ----------------------------------------------------------- store ---- */
    const settings = normalizeSettings({ rootDir: root, chunkSize: 240, chunkOverlap: 40, vectorDim: 64 })
    const store = new KnowledgeStore(settings, null)
    await store.loadSecurity()
    await store.init()
    await store.add({ title: 'Alpha doc', text: 'alpha topic first document', collection: 'alpha' })
    await store.add({ title: 'Beta doc', text: 'alpha topic second document', collection: 'beta' })
    await store.add({ title: 'Gamma doc', text: 'gamma only material', collection: 'gamma' })

    const scopedSearch = await store.search({ query: 'alpha', collections: ['alpha', 'beta'] })
    assert.ok(scopedSearch.results.length >= 2)
    assert.ok(scopedSearch.results.every((hit) => hit.collection === 'alpha' || hit.collection === 'beta'))
    assert.ok(!scopedSearch.results.some((hit) => hit.collection === 'gamma'))
    const single = await store.search({ query: 'gamma', collection: 'gamma' })
    assert.equal(single.results.length, 1)
    ok('store.search：多集合过滤 + 单集合兼容')

    const listed = await store.list({ collections: ['alpha'] })
    assert.equal(listed.total, 1)
    assert.equal(listed.docs[0].collection, 'alpha')
    ok('store.list：多集合过滤')

    /* ----------------------------------------------------------- tools ---- */
    const scopeMap = new Map([['session-alpha', ['alpha']]])
    const runtime = {
      settings,
      scopes: { collectionsFor: (id) => scopeMap.get(id) ?? [] },
      summary: () => '',
    }
    const tools = createToolDefinitions(store, runtime)
    const searchTool = tools.find((tool) => tool.name === 'kb_search')
    const listTool = tools.find((tool) => tool.name === 'kb_list')
    const signal = new AbortController().signal

    const scoped = await searchTool.execute({ query: 'alpha' }, { signal, agent: { id: 'session-alpha' } })
    assert.ok(scoped.results.length >= 1)
    assert.ok(scoped.results.every((hit) => hit.collection === 'alpha'))
    ok('kb_search：会话范围生效')

    const scopedList = await listTool.execute({ limit: 50 }, { signal, agent: { id: 'session-alpha' } })
    assert.equal(scopedList.total, 1)
    assert.equal(scopedList.docs[0].collection, 'alpha')
    ok('kb_list：会话范围生效')

    await assert.rejects(
      () => searchTool.execute({ query: 'alpha', collection: 'beta' }, { signal, agent: { id: 'session-alpha' } }),
      /不在本会话选定的知识库范围内/,
    )
    ok('kb_search：范围外集合被拒绝')

    const unscoped = await searchTool.execute({ query: 'alpha' }, { signal })
    assert.ok(unscoped.results.some((hit) => hit.collection === 'beta'))
    ok('kb_search：无 Session（MCP/面板）不受范围影响')

    /* ------------------------------------------------------------- api ---- */
    const handler = createApiHandler({
      getStore: () => store,
      runtime,
      mcpInfo: () => ({ enabled: false }),
      scopes: pruned,
    })
    server = createServer((request, response) => {
      handler(request, response).catch((error) => {
        response.writeHead(500, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: String(error) }))
      })
    })
    await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
    const base = `http://127.0.0.1:${server.address().port}/kb-api`
    const json = async (path, init) => {
      const response = await fetch(`${base}${path}`, init)
      return { status: response.status, body: await response.json() }
    }
    const postJson = (path, body) =>
      json(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

    const empty = await json('/selection?sessionId=api-session')
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.body.collections, [])
    const saved = await postJson('/selection', { sessionId: 'api-session', collections: ['alpha', 'missing'] })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body.collections, ['alpha'])
    assert.deepEqual(saved.body.rejected, ['missing'])
    const reread = await json('/selection?sessionId=api-session')
    assert.deepEqual(reread.body.collections, ['alpha'])
    ok('/kb-api/selection：读写和权限过滤')

    const badId = await json('/selection?sessionId=../x')
    assert.equal(badId.status, 400)
    const badBody = await postJson('/selection', { sessionId: 'api-session', collections: 'alpha' })
    assert.equal(badBody.status, 400)
    ok('/kb-api/selection：参数校验')

    /* -------------------------------------------------------- text only ---- */
    const pngPath = join(home, 'scan.png')
    await writeFile(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
    await assert.rejects(() => store.add({ filePath: pngPath, collection: 'alpha' }), /图片文件/)
    ok('text-only：图片文件被拒绝')

    const scannedPath = join(home, 'scanned.pdf')
    await writeFile(scannedPath, scannedPdf())
    await assert.rejects(() => store.add({ filePath: scannedPath, collection: 'alpha' }), /扫描件或图片版 PDF/)
    ok('text-only：无文字 PDF 被拒绝')

    const fromText = await store.add({ title: 'note', text: '可索引的文字资料', collection: 'alpha' })
    assert.ok(fromText.id)
    ok('text-only：文字内容照常入库')

    console.log(`\nselection: ${passed} passed, 0 failed`)
  } finally {
    if (server) await new Promise((resolvePromise) => server.close(resolvePromise))
    await rm(home, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
