/**
 * In-plugin updater for the Git-installed build.
 *
 * DSH's plugin manager cannot re-install an already-recorded Git dependency
 * (its before/after dependency diff is empty and it reports `ambiguous-install`),
 * and this profile runs without HMR, so the only supported upgrade path was
 * uninstall → reinstall → restart. This module shortens that to:
 *
 *   check the manifest URL → download the ZIP archive → verify the package
 *   name/version → stage it beside the installed package → atomic swap.
 *
 * The running Host keeps its already-loaded modules, so the new code applies on
 * the next DSH start; no uninstall is involved and user settings/scopes stay.
 *
 * Only the pinned repository is trusted by default. An intranet mirror can be
 * supplied through settings.update or DSH_KB_UPDATE_MANIFEST /
 * DSH_KB_UPDATE_TARBALL; both must be http(s).
 */
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { readZipEntries } from './zip.js'
import { DEFAULT_SETTINGS } from './settings.js'

const PACKAGE_NAME = 'dsh-knowledge-base-local'
const MANIFEST_TIMEOUT_MS = 8000
const ARCHIVE_TIMEOUT_MS = 60000
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024
const CHECK_TTL_MS = 10 * 60 * 1000
const AUTO_CHECK_DELAY_MS = 5000
const MAX_BACKUPS = 2
const REQUIRED_FILES = ['package.json', 'index.js', 'client.js', 'cordis.patch.yml']
const FALLBACK_FILES = ['index.js', 'client.js', 'kb.mjs', 'mcp-stdio.mjs', 'src', 'locale', 'icon.svg', 'cordis.patch.yml', 'package.json']

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Parse `X.Y.Z[-pre]` into comparable parts, or null when it is not a version. */
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(value ?? '').trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? '',
  }
}

/** Semver ordering for the subset this plugin publishes (numeric + prerelease). */
export function compareVersions(left, right) {
  const a = typeof left === 'string' ? parseVersion(left) : left
  const b = typeof right === 'string' ? parseVersion(right) : right
  if (!a || !b) throw new Error(`无效的版本号：${String(left)} / ${String(right)}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1
  }
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease === '') return 1
  if (b.prerelease === '') return -1
  return a.prerelease > b.prerelease ? 1 : -1
}

function httpUrl(value) {
  let parsed
  try {
    parsed = new URL(String(value ?? '').trim())
  } catch {
    throw new Error('更新源地址无效')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('更新源必须是 http(s) 地址')
  return parsed
}

async function fetchJson(url) {
  const parsed = httpUrl(url)
  parsed.searchParams.set('t', String(Date.now()))
  const response = await fetch(parsed, {
    headers: { accept: 'application/json', 'user-agent': `${PACKAGE_NAME}-updater` },
    signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return await response.json()
}

async function fetchArchive(url, maxBytes) {
  const parsed = httpUrl(url)
  const response = await fetch(parsed, {
    headers: { accept: 'application/zip, application/octet-stream', 'user-agent': `${PACKAGE_NAME}-updater` },
    signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS),
    redirect: 'follow',
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const declared = Number(response.headers.get('content-length') || 0)
  if (declared > maxBytes) throw new Error(`更新包过大（${declared} 字节）`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.length > maxBytes) throw new Error(`更新包过大（${buffer.length} 字节）`)
  return buffer
}

/** The single top-level directory a codeload archive wraps files in, if any. */
function packagePrefix(entries) {
  const hit = entries.find((entry) => !entry.directory && /^[^/]+\/package\.json$/.test(entry.name))
  return hit ? hit.name.slice(0, hit.name.lastIndexOf('/') + 1) : ''
}

function kept(rel, files) {
  if (rel === 'package.json') return true
  return files.some((item) => {
    const entry = String(item).replace(/^\.\//, '').replace(/\/+$/, '')
    return entry !== '' && (rel === entry || rel.startsWith(`${entry}/`))
  })
}

/** Write the archive's package files into `staging`, skipping only what `files` excludes. */
async function extractPackage(entries, prefix, staging, manifest) {
  const files = Array.isArray(manifest.files) && manifest.files.length > 0 ? manifest.files : FALLBACK_FILES
  const seen = new Set()
  for (const entry of entries) {
    if (entry.directory || !entry.name.startsWith(prefix)) continue
    const rel = entry.name.slice(prefix.length)
    if (rel === '') continue
    const parts = rel.split('/')
    if (rel.startsWith('/') || rel.includes('\\') || parts.some((part) => part === '' || part === '.' || part === '..')) continue
    if (!kept(rel, files)) continue
    const target = join(staging, ...parts)
    if (target !== staging && !target.startsWith(`${staging}${sep}`)) continue
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, entry.read())
    seen.add(rel)
  }
  for (const required of REQUIRED_FILES) {
    if (!seen.has(required)) throw new Error(`更新包缺少 ${required}`)
  }
}

export class PluginUpdater {
  constructor({ packageDir, getSettings, logger = console } = {}) {
    this.packageDir = packageDir
    this.getSettings = typeof getSettings === 'function' ? getSettings : () => ({})
    this.logger = logger
    this.currentVersion = null
    this.cache = null
    this.pending = null
    this.applying = false
    this.backupDir = null
  }

  /** The installed version (cached after the first read). */
  async version() {
    if (this.currentVersion !== null) return this.currentVersion
    const manifest = JSON.parse(await readFile(join(this.packageDir, 'package.json'), 'utf8'))
    this.currentVersion = String(manifest.version ?? '0.0.0')
    return this.currentVersion
  }

  /** Cached check; `force` bypasses the TTL (the manual "check" button). */
  async check({ force = false } = {}) {
    if (!force && this.cache !== null && Date.now() - this.cache.at < CHECK_TTL_MS) return this.cache.value
    if (this.pending !== null) return this.pending
    this.pending = this.checkNow()
      .then((value) => {
        this.cache = { at: Date.now(), value }
        return value
      })
      .finally(() => {
        this.pending = null
      })
    return this.pending
  }

  async checkNow() {
    const config = this.getSettings()?.update ?? {}
    const defaults = DEFAULT_SETTINGS.update
    const current = await this.version()
    const checkedAt = new Date().toISOString()
    const manifestUrl = String(process.env.DSH_KB_UPDATE_MANIFEST || config.manifestUrl || defaults.manifestUrl || '').trim()
    const tarballUrl = String(process.env.DSH_KB_UPDATE_TARBALL || config.tarballUrl || defaults.tarballUrl || '').trim()
    const base = { current, latest: null, available: false, checkedAt, source: manifestUrl || null, tarballUrl: tarballUrl || null }
    if ((config.enabled ?? defaults.enabled) === false) return { ...base, disabled: true }
    if (manifestUrl === '') return { ...base, error: '未配置更新源' }
    try {
      const manifest = await fetchJson(manifestUrl)
      if (manifest?.name !== PACKAGE_NAME) throw new Error(`更新源不是 ${PACKAGE_NAME}`)
      const latest = String(manifest.version ?? '')
      if (!parseVersion(latest)) throw new Error('更新源没有返回有效版本号')
      return { ...base, latest, available: compareVersions(latest, current) > 0 }
    } catch (error) {
      // Being offline is normal on an intranet; report it without failing the UI.
      return { ...base, error: messageOf(error) }
    }
  }

  /**
   * Download, verify and swap the installed package. The running Host keeps its
   * old modules; the caller must tell the user to restart DSH.
   */
  async apply() {
    if (this.applying) throw new Error('更新正在进行中，请稍候')
    this.applying = true
    try {
      const status = await this.check({ force: true })
      if (status.disabled) throw new Error('自动更新已在设置中关闭')
      if (status.error) throw new Error(`检查更新失败：${status.error}`)
      if (!status.available) throw new Error('已经是最新版本')
      if (!status.tarballUrl) throw new Error('未配置更新包地址')

      const archive = await fetchArchive(status.tarballUrl, MAX_ARCHIVE_BYTES)
      const zip = readZipEntries(archive, { maxEntries: 5000, maxEntryBytes: 16 * 1024 * 1024 })
      if (zip.error) throw new Error(`更新包无效：${zip.error}`)
      const prefix = packagePrefix(zip.entries)
      const manifestEntry = zip.entries.find((entry) => entry.name === `${prefix}package.json`)
      if (!manifestEntry) throw new Error('更新包里找不到 package.json')
      const manifest = JSON.parse(manifestEntry.read().toString('utf8'))
      if (manifest.name !== PACKAGE_NAME) throw new Error(`更新包不是 ${PACKAGE_NAME}`)
      const nextVersion = String(manifest.version ?? '')
      if (!parseVersion(nextVersion)) throw new Error('更新包没有有效版本号')
      if (compareVersions(nextVersion, status.current) <= 0) throw new Error('更新包版本不高于当前版本')

      const info = await lstat(this.packageDir).catch(() => null)
      if (!info) throw new Error(`插件目录不存在：${this.packageDir}`)
      if (info.isSymbolicLink()) throw new Error('插件目录是符号链接（本地开发/链接安装），请手动更新')
      if (!this.packageDir.split(sep).includes('node_modules')) throw new Error('插件不是安装到 node_modules，已拒绝自动替换')

      const staging = await mkdtemp(join(dirname(this.packageDir), '.dsh-kb-stage-'))
      try {
        await extractPackage(zip.entries, prefix, staging, manifest)
        const backup = `${this.packageDir}.bak-${Date.now()}`
        await rename(this.packageDir, backup)
        try {
          await rename(staging, this.packageDir)
        } catch (error) {
          await rename(backup, this.packageDir).catch(() => {})
          throw error
        }
        this.backupDir = backup
        this.currentVersion = nextVersion
        this.cache = {
          at: Date.now(),
          value: {
            current: nextVersion,
            latest: nextVersion,
            available: false,
            checkedAt: new Date().toISOString(),
            source: status.source,
            tarballUrl: status.tarballUrl,
          },
        }
        await this.pruneBackups()
        return { from: status.current, to: nextVersion, restartRequired: true, packageDir: this.packageDir, backup }
      } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {})
        throw error
      }
    } finally {
      this.applying = false
    }
  }

  /** Keep the last few backups beside the package; they survive a bad release. */
  async pruneBackups() {
    const parent = dirname(this.packageDir)
    const prefix = `${this.packageDir.split(sep).pop()}.bak-`
    const names = await readdir(parent).catch(() => [])
    const backups = names
      .filter((name) => name.startsWith(prefix))
      .sort()
      .reverse()
    for (const name of backups.slice(MAX_BACKUPS)) {
      await rm(join(parent, name), { recursive: true, force: true }).catch(() => {})
    }
  }

  /** Check shortly after startup, then on the configured interval. */
  startAutoCheck() {
    const run = () => {
      this.check().catch((error) => this.logger?.warn?.(`[dsh-knowledge-base] update check: ${messageOf(error)}`))
    }
    const initial = setTimeout(run, AUTO_CHECK_DELAY_MS)
    initial.unref?.()
    const hours = Math.max(1, Number(this.getSettings()?.update?.checkIntervalHours) || 6)
    const interval = setInterval(run, hours * 60 * 60 * 1000)
    interval.unref?.()
    return () => {
      clearTimeout(initial)
      clearInterval(interval)
    }
  }
}
