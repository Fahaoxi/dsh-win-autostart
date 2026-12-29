/**
 * Windows per-user autostart via HKCU\...\Run.
 *
 * Only one value owned by this plugin is ever written or removed. Other
 * startup entries, including a user's own "DSH Desktop" entry, are untouched.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

/** Registry subkey under HKCU that Windows runs at interactive sign-in. */
export const RUN_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'

/** Explorer's per-entry approval list, shown in Task Manager > Startup apps. */
export const APPROVED_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'

/** Value name owned by this plugin. */
export const VALUE_NAME = 'DSH Desktop Autostart (dsh-win-autostart)'

/** reg.exe hex for Explorer's enabled marker: version 2 followed by zeroed reserved bytes. */
export const ENABLED_APPROVAL_DATA = '020000000000000000000000'

/** Environment variable that pins the executable (development and tests). */
export const EXE_OVERRIDE = 'DSH_WIN_AUTOSTART_EXE'

/** Environment variable that redirects registry writes to a test subkey. */
export const KEY_OVERRIDE = 'DSH_WIN_AUTOSTART_REGISTRY_KEY'

/**
 * Quote an executable path for a Run value.
 * @param {string} executable - absolute path of the desktop executable.
 * @returns {string} command line stored in the registry.
 */
export function buildRunCommand(executable) {
  if (typeof executable !== 'string' || executable.length === 0) {
    throw new TypeError('executable path must be a non-empty string')
  }
  if (executable.includes('"')) {
    throw new TypeError('executable path must not contain double quotes')
  }
  return `"${executable}"`
}

function isFile(file) {
  try {
    return existsSync(file) && statSync(file).isFile()
  } catch {
    return false
  }
}

function listDesktopExecutables(root) {
  try {
    return readdirSync(root)
      .filter(name => /\.exe$/i.test(name))
      .filter(name => !/^(uninstall|update|elevate|squirrel|.*crash.*|.*reporter.*)/i.test(name))
      .map(name => path.join(root, name))
      .filter(isFile)
  } catch {
    return []
  }
}

/**
 * Locate the DSH Desktop executable that should start at sign-in.
 *
 * Resolution order:
 * 1. `DSH_WIN_AUTOSTART_EXE` (authoritative override; missing file = failure).
 * 2. electron-builder's portable executable environment.
 * 3. The current executable when the Host is not a bare Node/Electron binary.
 * 4. The installed desktop layout around a bundled Node executable or
 *    Electron's `process.resourcesPath`.
 *
 * A standalone CLI on a separate Node installation has no desktop executable
 * to guess; set the override there or configure the plugin from DSH Desktop.
 *
 * @param {{ env?: Record<string, string | undefined>, execPath?: string,
 *   resourcesPath?: string | undefined, exists?: (file: string) => boolean }} [options]
 * @returns {{ path: string | null, source: string | null, tried: string[] }}
 */
export function resolveDesktopExecutable(options = {}) {
  const env = options.env ?? process.env
  const execPath = options.execPath ?? process.execPath
  const resourcesPath = options.resourcesPath ?? process.resourcesPath
  const exists = options.exists ?? isFile
  const tried = []
  const remember = candidate => {
    if (typeof candidate !== 'string' || candidate.trim() === '') return
    const normalized = path.resolve(candidate.trim().replace(/^"(.*)"$/, '$1'))
    if (!tried.some(item => item.toLowerCase() === normalized.toLowerCase())) tried.push(normalized)
  }
  const found = (candidate, source) => {
    remember(candidate)
    if (tried.length === 0) return null
    return { path: tried[0], source, tried: [...tried] }
  }

  const pinned = env[EXE_OVERRIDE]
  if (typeof pinned === 'string' && pinned.trim() !== '') {
    const result = found(pinned, 'override')
    return result && exists(result.path) ? result : { path: null, source: null, tried }
  }

  const portable = env.PORTABLE_EXECUTABLE_FILE
  if (typeof portable === 'string' && portable.trim() !== '') {
    const result = found(portable, 'portable')
    if (result && exists(result.path)) return result
    tried.length = 0
  }

  if (typeof execPath === 'string' && execPath !== '') {
    const base = path.basename(execPath).toLowerCase()
    if (base !== 'node.exe' && base !== 'node' && base !== 'electron.exe') {
      const result = found(execPath, 'process')
      if (result && exists(result.path)) return result
      tried.length = 0
    }
  }

  const roots = new Set()
  if (typeof resourcesPath === 'string' && resourcesPath !== ''
    && path.basename(resourcesPath).toLowerCase() === 'resources') {
    roots.add(path.dirname(path.resolve(resourcesPath)))
  }
  if (typeof execPath === 'string' && execPath !== ''
    && path.basename(execPath).toLowerCase() === 'node.exe') {
    let dir = path.dirname(path.resolve(execPath))
    for (let depth = 0; depth < 10; depth++) {
      if (path.basename(dir).toLowerCase() === 'resources') {
        roots.add(path.dirname(dir))
        break
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }

  for (const root of roots) {
    const conventional = path.join(root, 'DeepSeek Harness.exe')
    if (isFile(conventional)) {
      remember(conventional)
      return { path: conventional, source: 'desktop-layout', tried: [...tried] }
    }
    const executables = listDesktopExecutables(root)
    if (executables.length === 1) {
      remember(executables[0])
      return { path: executables[0], source: 'desktop-layout', tried: [...tried] }
    }
    // Record why the layout did not resolve, without guessing among several binaries.
    remember(conventional)
  }

  return { path: null, source: null, tried }
}

/**
 * Thin wrapper around Windows' built-in reg.exe.
 * @param {{ env?: Record<string, string | undefined>, key?: string,
 *   run?: typeof execFileSync }} [options]
 */
export function createRegistry(options = {}) {
  const env = options.env ?? process.env
  const key = options.key ?? RUN_KEY
  const approvedKey = options.approvedKey ?? (key === RUN_KEY ? APPROVED_KEY : `${key}\\StartupApproved`)
  const run = options.run ?? execFileSync
  const systemRoot = env.SystemRoot || env.windir || 'C:\\Windows'
  const regExe = path.join(systemRoot, 'System32', 'reg.exe')
  const qualifiedKey = `HKCU\\${key}`
  const qualifiedApprovalKey = `HKCU\\${approvedKey}`

  const invoke = args => {
    try {
      const output = run(regExe, args, {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 15000,
      })
      return { ok: true, output: typeof output === 'string' ? output : String(output ?? '') }
    } catch (error) {
      return {
        ok: false,
        status: typeof error?.status === 'number' ? error.status : null,
        stderr: Buffer.isBuffer(error?.stderr) ? error.stderr.toString('utf8') : String(error?.stderr ?? ''),
        message: error?.message ?? String(error),
      }
    }
  }

  const describeFailure = (operation, result) => {
    const detail = result.stderr.trim() || result.message
    return `reg.exe ${operation} failed${result.status === null ? '' : ` (exit ${result.status})`}: ${detail}`
  }

  return {
    /** @returns {{ exists: boolean, value: string | null }} */
    read() {
      const result = invoke(['query', qualifiedKey, '/v', VALUE_NAME, '/reg:64'])
      if (!result.ok) {
        // reg.exe exits 1 when the value (or its key) does not exist yet.
        if (result.status === 1) return { exists: false, value: null }
        throw new Error(describeFailure('query', result))
      }
      const line = result.output.split(/\r?\n/).find(text => text.includes(VALUE_NAME) && /REG_(?:EXPAND_)?SZ/i.test(text))
      if (!line) throw new Error('reg.exe query returned an unexpected format')
      const match = line.match(/REG_(?:EXPAND_)?SZ\s+(.*)$/i)
      return { exists: true, value: match ? match[1].trim() : null }
    },
    /** @param {string} command */
    write(command) {
      const result = invoke(['add', qualifiedKey, '/v', VALUE_NAME, '/t', 'REG_SZ', '/d', command, '/f', '/reg:64'])
      if (!result.ok) throw new Error(describeFailure('add', result))
    },
    /** @returns {boolean} whether a value was removed. */
    remove() {
      const current = this.read()
      if (!current.exists) return false
      const result = invoke(['delete', qualifiedKey, '/v', VALUE_NAME, '/f', '/reg:64'])
      if (!result.ok) throw new Error(describeFailure('delete', result))
      return true
    },
    /** @returns {{ exists: boolean, data: string | null }} */
    readApproval() {
      const result = invoke(['query', qualifiedApprovalKey, '/v', VALUE_NAME, '/reg:64'])
      if (!result.ok) {
        if (result.status === 1) return { exists: false, data: null }
        throw new Error(describeFailure('query', result))
      }
      const line = result.output.split(/\r?\n/).find(text => text.includes(VALUE_NAME) && /\bREG_BINARY\b/i.test(text))
      if (!line) throw new Error('reg.exe query returned an unexpected StartupApproved format')
      const data = line.replace(/^.*?\bREG_BINARY\b/i, '').replace(/\s+/g, '').toUpperCase()
      return { exists: true, data }
    },
    /** Write Explorer's canonical enabled marker for this plugin's value. */
    writeApproval() {
      const result = invoke([
        'add', qualifiedApprovalKey, '/v', VALUE_NAME, '/t', 'REG_BINARY',
        '/d', ENABLED_APPROVAL_DATA, '/f', '/reg:64',
      ])
      if (!result.ok) throw new Error(describeFailure('add', result))
    },
    /** @returns {boolean} whether this plugin's approval marker was removed. */
    removeApproval() {
      const current = this.readApproval()
      if (!current.exists) return false
      const result = invoke(['delete', qualifiedApprovalKey, '/v', VALUE_NAME, '/f', '/reg:64'])
      if (!result.ok) throw new Error(describeFailure('delete', result))
      return true
    },
  }
}

/**
 * Make the registry match the requested switch state.
 * @param {{ enabled: boolean, registry: ReturnType<typeof createRegistry>,
 *   resolveTarget?: () => { path: string | null, source: string | null, tried?: string[] } }} input
 * @returns {{ changed: boolean, action: 'absent' | 'removed' | 'cleaned' | 'added' | 'updated' | 'approved' | 'unchanged',
 *   executable?: string, command?: string }}
 */
export function reconcileAutostart(input) {
  const { enabled, registry } = input
  const resolveTarget = input.resolveTarget ?? (() => resolveDesktopExecutable())
  if (!enabled) {
    const removedRun = registry.remove()
    const removedApproval = registry.removeApproval()
    if (removedRun) return { changed: true, action: 'removed' }
    if (removedApproval) return { changed: true, action: 'cleaned' }
    return { changed: false, action: 'absent' }
  }
  const target = resolveTarget()
  if (!target?.path) {
    const error = new Error('Could not locate the DSH Desktop executable for autostart')
    error.code = 'DSH_AUTOSTART_NO_TARGET'
    error.tried = target?.tried ?? []
    throw error
  }
  const command = buildRunCommand(target.path)
  const current = registry.read()
  const approval = registry.readApproval()
  const runNeedsWrite = !current.exists || current.value !== command
  const approvalNeedsWrite = !approval.exists || approval.data !== ENABLED_APPROVAL_DATA

  if (runNeedsWrite) registry.write(command)
  if (approvalNeedsWrite) registry.writeApproval()

  const action = runNeedsWrite
    ? (current.exists ? 'updated' : 'added')
    : (approvalNeedsWrite ? 'approved' : 'unchanged')
  return {
    changed: runNeedsWrite || approvalNeedsWrite,
    action,
    executable: target.path,
    command,
  }
}
