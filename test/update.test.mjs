/**
 * In-plugin updater self-check.
 *
 * Serves a fake release (manifest + ZIP) from a local HTTP server, then drives
 * PluginUpdater through check → download → verify → atomic swap. Also mounts
 * /kb-api/update with a stub updater to check the route plumbing. Only temp
 * directories are touched.
 *   node test/update.test.mjs
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PluginUpdater, compareVersions, parseVersion } from '../src/update.js'
import { KnowledgeStore } from '../src/store.js'
import { normalizeSettings } from '../src/settings.js'
import { createApiHandler } from '../src/api.js'

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c
  }
  return table
})()

function crc32(buffer) {
  let c = 0 ^ -1
  for (let i = 0; i < buffer.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buffer[i]) & 0xff]
  return (c ^ -1) >>> 0
}

/** Minimal stored-only ZIP writer for the fake release archive. */
function buildZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const data = Buffer.from(entry.data, 'utf8')
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, name, data)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt16LE(0, 8)
    record.writeUInt16LE(0, 10)
    record.writeUInt16LE(0, 12)
    record.writeUInt16LE(0, 14)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(data.length, 20)
    record.writeUInt32LE(data.length, 24)
    record.writeUInt16LE(name.length, 28)
    record.writeUInt16LE(0, 30)
    record.writeUInt16LE(0, 32)
    record.writeUInt16LE(0, 34)
    record.writeUInt16LE(0, 36)
    record.writeUInt32LE(0, 38)
    record.writeUInt32LE(offset, 42)
    central.push(record, name)
    offset += local.length + name.length + data.length
  }
  const body = Buffer.concat(chunks)
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(body.length, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([body, directory, end])
}

function releaseZip(version) {
  return buildZip([
    {
      name: 'dsh-knowledge-base-local-main/package.json',
      data: JSON.stringify(
        {
          name: 'dsh-knowledge-base-local',
          version,
          type: 'module',
          files: ['index.js', 'client.js', 'cordis.patch.yml', 'src/', 'package.json'],
        },
        null,
        2,
      ),
    },
    { name: 'dsh-knowledge-base-local-main/index.js', data: `export const version = '${version}'\n` },
    { name: 'dsh-knowledge-base-local-main/client.js', data: '// client\n' },
    { name: 'dsh-knowledge-base-local-main/cordis.patch.yml', data: '- insert: []\n' },
    { name: 'dsh-knowledge-base-local-main/src/selection.js', data: '// selection\n' },
    { name: 'dsh-knowledge-base-local-main/test/ignored.js', data: '// should not be copied\n' },
  ])
}

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-update-test-'))
  process.env.DSH_HOME = home
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }
  let server = null

  try {
    /* ------------------------------------------------------- versions ---- */
    assert.ok(parseVersion('1.2.3'))
    assert.equal(parseVersion('nope'), null)
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0)
    assert.equal(compareVersions('1.2.4', '1.2.3'), 1)
    assert.equal(compareVersions('1.2.3', '1.3.0'), -1)
    assert.equal(compareVersions('2.0.0-rc.1', '2.0.0'), -1)
    ok('version: 解析与比较')

    /* ------------------------------------------------------ fake release -- */
    const nextVersion = '9.9.9'
    server = createServer((request, response) => {
      if (request.url?.startsWith('/package.json')) {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ name: 'dsh-knowledge-base-local', version: nextVersion }))
        return
      }
      if (request.url?.startsWith('/release.zip')) {
        response.writeHead(200, { 'content-type': 'application/zip' })
        response.end(releaseZip(nextVersion))
        return
      }
      response.writeHead(404)
      response.end('not found')
    })
    await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise))
    const base = `http://127.0.0.1:${server.address().port}`

    /* ------------------------------------------------------------- swap --- */
    const profileDir = join(home, 'profile')
    const packageDir = join(profileDir, 'node_modules', 'dsh-knowledge-base-local')
    await mkdir(packageDir, { recursive: true })
    await writeFile(
      join(packageDir, 'package.json'),
      JSON.stringify({ name: 'dsh-knowledge-base-local', version: '1.0.0', files: ['index.js'] }),
    )
    await writeFile(join(packageDir, 'index.js'), '// old\n')

    const settings = {
      update: { enabled: true, manifestUrl: `${base}/package.json`, tarballUrl: `${base}/release.zip`, checkIntervalHours: 6 },
    }
    const updater = new PluginUpdater({ packageDir, getSettings: () => settings })
    const status = await updater.check({ force: true })
    assert.equal(status.current, '1.0.0')
    assert.equal(status.latest, nextVersion)
    assert.equal(status.available, true)
    ok('check：发现新版本')

    const result = await updater.apply()
    assert.equal(result.from, '1.0.0')
    assert.equal(result.to, nextVersion)
    assert.equal(result.restartRequired, true)
    const manifest = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'))
    assert.equal(manifest.version, nextVersion)
    assert.match(await readFile(join(packageDir, 'index.js'), 'utf8'), /9\.9\.9/)
    assert.ok((await readdir(join(packageDir, 'src'))).includes('selection.js'))
    await assert.rejects(() => readFile(join(packageDir, 'test', 'ignored.js')), /ENOENT/)
    const backups = (await readdir(join(profileDir, 'node_modules'))).filter((name) => name.includes('.bak-'))
    assert.equal(backups.length, 1)
    ok('apply：校验、按 files 过滤、原子替换、保留备份')

    const again = await updater.check({ force: true })
    assert.equal(again.available, false)
    assert.equal(again.current, nextVersion)
    ok('apply 后已是最新')

    /* -------------------------------------------------------------- api --- */
    const store = new KnowledgeStore(normalizeSettings({ rootDir: join(home, 'kb'), vectorDim: 64 }), null)
    await store.loadSecurity()
    await store.init()
    const calls = []
    const stub = {
      check: async () => ({ current: '1.0.0', latest: '1.0.1', available: true, checkedAt: new Date().toISOString() }),
      apply: async () => {
        calls.push('apply')
        return { from: '1.0.0', to: '1.0.1', restartRequired: true }
      },
    }
    const handler = createApiHandler({ getStore: () => store, runtime: { settings: store.settings }, updater: stub })
    const apiServer = createServer((request, response) => {
      handler(request, response).catch((error) => {
        response.writeHead(500)
        response.end(String(error))
      })
    })
    await new Promise((resolvePromise) => apiServer.listen(0, '127.0.0.1', resolvePromise))
    const apiBase = `http://127.0.0.1:${apiServer.address().port}/kb-api`
    const read = await fetch(`${apiBase}/update?force=1`)
    assert.equal(read.status, 200)
    assert.equal((await read.json()).available, true)
    const applied = await fetch(`${apiBase}/update`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(applied.status, 200)
    assert.equal((await applied.json()).to, '1.0.1')
    assert.deepEqual(calls, ['apply'])
    await new Promise((resolvePromise) => apiServer.close(resolvePromise))
    ok('/kb-api/update：GET 状态 + POST 更新')

    console.log(`\nupdate: ${passed} passed, 0 failed`)
  } finally {
    if (server) await new Promise((resolvePromise) => server.close(resolvePromise))
    await rm(home, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
