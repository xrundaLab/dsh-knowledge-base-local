/**
 * Shared settings for a Web gateway: /etc/dsh/knowledge-base/settings.json
 * (or DSH_KB_CONFIG) applies to every user; the per-user file still wins.
 *   node test/settings-shared.test.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  loadSettings,
  saveSettings,
  settingsLocation,
  sharedSettingsLocation,
} from '../src/settings.js'
import { settingsFilePath } from '../src/util.js'
import { selectionFilePath } from '../src/selection.js'

async function main() {
  const home = await mkdtemp(join(tmpdir(), 'kb-shared-settings-'))
  const shared = join(home, 'etc', 'knowledge-base', 'settings.json')
  const previous = process.env.DSH_KB_CONFIG
  process.env.DSH_HOME = home
  process.env.DSH_KB_CONFIG = shared
  let passed = 0
  const ok = (name) => {
    passed++
    console.log(`ok   - ${name}`)
  }

  try {
    await mkdir(dirname(shared), { recursive: true })
    await writeFile(
      shared,
      JSON.stringify({ rootDir: '/opt/shared-kb', tools: { allowWrite: false }, update: { enabled: false } }),
    )

    const fromShared = await loadSettings()
    assert.equal(fromShared.rootDir, '/opt/shared-kb')
    assert.equal(fromShared.tools.allowWrite, false)
    assert.equal(fromShared.update.enabled, false)
    ok('shared settings：无用户文件时生效')

    await mkdir(dirname(settingsFilePath()), { recursive: true })
    await writeFile(settingsFilePath(), JSON.stringify({ rootDir: '/home/user-kb', tools: { allowWrite: true } }))
    const overridden = await loadSettings()
    assert.equal(overridden.rootDir, '/home/user-kb')
    assert.equal(overridden.tools.allowWrite, true)
    assert.equal(overridden.update.enabled, false)
    ok('per-user settings 覆盖 shared，其余字段继续继承')

    await saveSettings({ chunkSize: 640 })
    const saved = await loadSettings()
    assert.equal(saved.rootDir, '/home/user-kb')
    assert.equal(saved.chunkSize, 640)
    assert.equal(saved.update.enabled, false)
    ok('saveSettings 只写用户文件，shared 仍生效')

    assert.equal(settingsLocation(), settingsFilePath())
    assert.equal(sharedSettingsLocation(), shared)
    assert.equal(selectionFilePath(), join(dirname(settingsFilePath()), 'sessions.json'))
    ok('路径：用户 settings 与会话文件仍按 DSH_HOME')

    console.log(`\nsettings-shared: ${passed} passed, 0 failed`)
  } finally {
    if (previous === undefined) delete process.env.DSH_KB_CONFIG
    else process.env.DSH_KB_CONFIG = previous
    await rm(home, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
