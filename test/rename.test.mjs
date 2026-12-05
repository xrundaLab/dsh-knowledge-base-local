/**
 * Collection rename: store metadata, document frontmatter, session scopes and
 * the /kb-api route.
 *   node test/rename.test.mjs
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'
import { SessionScopes } from '../src/selection.js'
import { createApiHandler } from '../src/api.js'

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-rename-test-'))
  process.env.DSH_HOME = home
  const root = join(home, 'kb')
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }
  let server = null

  try {
    const store = new KnowledgeStore(normalizeSettings({ rootDir: root, vectorDim: 64 }), null)
    await store.loadSecurity()
    await store.init()
    const first = await store.add({ title: 'doc-a', text: 'alpha content', collection: 'Alpha' })
    const second = await store.add({ title: 'doc-b', text: 'beta content', collection: 'Alpha' })
    await store.add({ title: 'doc-c', text: 'gamma content', collection: 'Gamma' })

    const scopes = new SessionScopes()
    await scopes.load()
    await scopes.set('session-1', ['Alpha'])
    assert.equal(await scopes.renameCollection('Alpha', 'Beta'), 1)
    assert.deepEqual(scopes.collectionsFor('session-1'), ['Beta'])
    ok('SessionScopes：跟随集合改名')

    const result = await store.renameCollection('Alpha', 'Beta')
    assert.deepEqual(result, { from: 'Alpha', to: 'Beta', renamed: 2, grants: 0 })
    assert.equal((await store.list({ collection: 'Beta' })).total, 2)
    assert.equal((await store.list({ collection: 'Alpha' })).total, 0)
    const names = (await store.collections()).map((item) => item.name)
    assert.ok(names.includes('Beta'))
    assert.ok(!names.includes('Alpha'))
    const body = await readFile(join(root, 'docs', `${first.id}.md`), 'utf8')
    assert.match(body, /collection: "Beta"/)
    assert.equal((await store.read({ id: second.id })).collection, 'Beta')
    ok('store.renameCollection：清单/文档/frontmatter 同步')

    await assert.rejects(() => store.renameCollection('default', 'X'), /default collection/)
    await assert.rejects(() => store.renameCollection('Beta', 'Gamma'), /already exists/)
    await assert.rejects(() => store.renameCollection('Missing', 'Other'), /collection not found/)
    ok('rename：默认集合/重名/不存在均被拒绝')

    const handler = createApiHandler({
      getStore: () => store,
      runtime: { settings: store.settings },
      scopes,
    })
    server = createServer((request, response) => {
      handler(request, response).catch((error) => {
        response.writeHead(500)
        response.end(String(error))
      })
    })
    await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
    const base = `http://127.0.0.1:${server.address().port}/kb-api`
    await scopes.set('api-session', ['Gamma'])
    const response = await fetch(`${base}/collection`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rename: true, from: 'Gamma', to: 'Delta' }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.to, 'Delta')
    assert.deepEqual(scopes.collectionsFor('api-session'), ['Delta'])
    assert.equal((await store.list({ collection: 'Delta' })).total, 1)
    ok('/kb-api/collection：rename + 会话范围跟随')

    console.log(`\nrename: ${passed} passed, 0 failed`)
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
