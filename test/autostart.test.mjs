import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ENABLED_APPROVAL_DATA,
  EXE_OVERRIDE,
  VALUE_NAME,
  buildRunCommand,
  createRegistry,
  reconcileAutostart,
  resolveDesktopExecutable,
} from '../lib/autostart.js'

test('buildRunCommand wraps the executable in quotes and rejects unsafe input', () => {
  assert.equal(
    buildRunCommand('C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe'),
    '"C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe"',
  )
  assert.throws(() => buildRunCommand(''), TypeError)
  assert.throws(() => buildRunCommand('C:\\bad"path.exe'), TypeError)
})

test('resolveDesktopExecutable finds the desktop executable beside resources', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-win-autostart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const resources = path.join(root, 'resources')
  const executable = path.join(root, 'DeepSeek Harness.exe')
  mkdirSync(resources, { recursive: true })
  writeFileSync(executable, '')
  writeFileSync(path.join(resources, 'app.asar'), '')

  const found = resolveDesktopExecutable({
    env: {},
    execPath: 'D:\\somewhere\\else\\node.exe',
    resourcesPath: resources,
  })
  assert.deepEqual(found, { path: executable, source: 'desktop-layout', tried: [executable] })
})

test('resolveDesktopExecutable walks up from the bundled Node to the desktop root', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-win-autostart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const executable = path.join(root, 'DeepSeek Harness.exe')
  const nodeBin = path.join(root, 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin')
  mkdirSync(nodeBin, { recursive: true })
  writeFileSync(executable, '')
  const bundledNode = path.join(nodeBin, 'node.exe')
  writeFileSync(bundledNode, '')

  const found = resolveDesktopExecutable({ env: {}, execPath: bundledNode, resourcesPath: null })
  assert.equal(found.path, executable)
  assert.equal(found.source, 'desktop-layout')
})

test('resolveDesktopExecutable accepts a direct process path and an override', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-win-autostart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const executable = path.join(root, 'DeepSeek Harness.exe')
  writeFileSync(executable, '')

  assert.deepEqual(
    resolveDesktopExecutable({ env: {}, execPath: executable, resourcesPath: null }),
    { path: executable, source: 'process', tried: [executable] },
  )
  assert.deepEqual(
    resolveDesktopExecutable({ env: { [EXE_OVERRIDE]: `"${executable}"` }, execPath: process.execPath }),
    { path: executable, source: 'override', tried: [executable] },
  )
})

test('resolveDesktopExecutable never falls back when the pinned override is missing', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-win-autostart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const executable = path.join(root, 'DeepSeek Harness.exe')
  const missing = path.join(root, 'renamed-away.exe')
  writeFileSync(executable, '')

  const found = resolveDesktopExecutable({
    env: { [EXE_OVERRIDE]: missing },
    execPath: executable,
  })
  assert.equal(found.path, null)
  assert.equal(found.source, null)
  assert.deepEqual(found.tried, [missing])
})

test('resolveDesktopExecutable does not guess for a standalone Node CLI', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-win-autostart-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const nodeBin = path.join(root, 'nodejs')
  mkdirSync(nodeBin)
  const standaloneNode = path.join(nodeBin, 'node.exe')
  writeFileSync(standaloneNode, '')

  const found = resolveDesktopExecutable({ env: {}, execPath: standaloneNode, resourcesPath: null })
  assert.equal(found.path, null)
  assert.equal(found.source, null)
})

function memoryRegistry(initial = null, initialApproval = initial === null ? null : ENABLED_APPROVAL_DATA) {
  const state = { value: initial, approval: initialApproval, writes: 0, deletes: 0, approvalWrites: 0, approvalDeletes: 0 }
  return Object.assign(state, {
    read() {
      return { exists: state.value !== null, value: state.value }
    },
    write(command) {
      state.value = command
      state.writes++
    },
    remove() {
      state.deletes++
      if (state.value === null) return false
      state.value = null
      return true
    },
    readApproval() {
      return { exists: state.approval !== null, data: state.approval }
    },
    writeApproval() {
      state.approval = ENABLED_APPROVAL_DATA
      state.approvalWrites++
    },
    removeApproval() {
      state.approvalDeletes++
      if (state.approval === null) return false
      state.approval = null
      return true
    },
  })
}

const TARGET = 'C:\\Program Files\\DeepSeek Harness\\DeepSeek Harness.exe'
const COMMAND = `"${TARGET}"`
const resolveTarget = () => ({ path: TARGET, source: 'test', tried: [TARGET] })

test('reconcileAutostart does nothing when off and absent', () => {
  const registry = memoryRegistry()
  const result = reconcileAutostart({ enabled: false, registry, resolveTarget })
  assert.deepEqual(result, { changed: false, action: 'absent' })
  assert.equal(registry.writes, 0)
  assert.equal(registry.value, null)
  assert.equal(registry.approvalDeletes, 1)
  assert.equal(registry.approval, null)
})

test('reconcileAutostart adds the quoted desktop path when turned on', () => {
  const registry = memoryRegistry()
  const result = reconcileAutostart({ enabled: true, registry, resolveTarget })
  assert.deepEqual(result, { changed: true, action: 'added', executable: TARGET, command: COMMAND })
  assert.equal(registry.value, COMMAND)
  assert.equal(registry.writes, 1)
  assert.equal(registry.approvalWrites, 1)
  assert.equal(registry.approval, ENABLED_APPROVAL_DATA)
})

test('reconcileAutostart leaves an identical entry untouched', () => {
  const registry = memoryRegistry(COMMAND)
  const result = reconcileAutostart({ enabled: true, registry, resolveTarget })
  assert.equal(result.action, 'unchanged')
  assert.equal(result.changed, false)
  assert.equal(registry.writes, 0)
  assert.equal(registry.approvalWrites, 0)
})

test('reconcileAutostart repairs a stale or differently quoted entry', () => {
  const registry = memoryRegistry(`"D:\\Old Install\\DeepSeek Harness.exe"`)
  const result = reconcileAutostart({ enabled: true, registry, resolveTarget })
  assert.equal(result.action, 'updated')
  assert.equal(result.changed, true)
  assert.equal(registry.value, COMMAND)
  assert.equal(registry.writes, 1)
})

test('reconcileAutostart removes only its own entry when turned off', () => {
  const registry = memoryRegistry(COMMAND)
  const result = reconcileAutostart({ enabled: false, registry, resolveTarget })
  assert.deepEqual(result, { changed: true, action: 'removed' })
  assert.equal(registry.value, null)
  assert.equal(registry.deletes, 1)
  assert.equal(registry.approval, null)
  assert.equal(registry.approvalDeletes, 1)
})

test('reconcileAutostart restores Explorer approval even when the Run value is already correct', () => {
  for (const disabled of [null, '030000000000000000000000']) {
    const registry = memoryRegistry(COMMAND, disabled)
    const result = reconcileAutostart({ enabled: true, registry, resolveTarget })
    assert.deepEqual(result, { changed: true, action: 'approved', executable: TARGET, command: COMMAND })
    assert.equal(registry.writes, 0)
    assert.equal(registry.approvalWrites, 1)
    assert.equal(registry.approval, ENABLED_APPROVAL_DATA)
  }
})

test('reconcileAutostart cleans a stale approval when switched off with no Run value', () => {
  const registry = memoryRegistry(null, ENABLED_APPROVAL_DATA)
  const result = reconcileAutostart({ enabled: false, registry, resolveTarget })
  assert.deepEqual(result, { changed: true, action: 'cleaned' })
  assert.equal(registry.deletes, 1)
  assert.equal(registry.approvalDeletes, 1)
  assert.equal(registry.approval, null)
})

test('reconcileAutostart reports a missing target without touching the registry', () => {
  const registry = memoryRegistry()
  assert.throws(
    () => reconcileAutostart({
      enabled: true,
      registry,
      resolveTarget: () => ({ path: null, source: null, tried: ['C:\\missing.exe'] }),
    }),
    error => error.code === 'DSH_AUTOSTART_NO_TARGET' && error.tried[0] === 'C:\\missing.exe',
  )
  assert.equal(registry.writes, 0)
  assert.equal(registry.value, null)
  assert.equal(registry.approvalWrites, 0)
})

test('reg.exe adapter round-trips only its own value in a temporary HKCU subkey', {
  skip: process.platform !== 'win32' ? 'Windows registry only' : false,
}, t => {
  const subkey = `Software\\dsh-win-autostart-test-${process.pid}-${Date.now()}`
  const qualified = `HKCU\\${subkey}`
  const approvedQualified = `HKCU\\${subkey}\\StartupApproved`
  const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
  const reg = args => execFileSync(regExe, args, { encoding: 'utf8', windowsHide: true })
  t.after(() => {
    try { reg(['delete', qualified, '/f']) } catch { /* the key may already be gone */ }
  })

  reg(['add', qualified, '/v', 'Unrelated', '/t', 'REG_SZ', '/d', 'keep-me', '/f'])
  reg(['add', approvedQualified, '/v', 'UnrelatedApproved', '/t', 'REG_BINARY', '/d', '01020304', '/f'])
  const registry = createRegistry({ key: subkey })

  assert.deepEqual(registry.read(), { exists: false, value: null })
  registry.write(COMMAND)
  assert.deepEqual(registry.read(), { exists: true, value: COMMAND })

  const replacement = '"D:\\Apps\\DeepSeek Harness.exe"'
  registry.write(replacement)
  assert.deepEqual(registry.read(), { exists: true, value: replacement })

  assert.equal(registry.remove(), true)
  assert.deepEqual(registry.read(), { exists: false, value: null })
  assert.equal(registry.remove(), false)

  assert.deepEqual(registry.readApproval(), { exists: false, data: null })
  registry.writeApproval()
  assert.deepEqual(registry.readApproval(), { exists: true, data: ENABLED_APPROVAL_DATA })
  reg(['add', approvedQualified, '/v', VALUE_NAME, '/t', 'REG_BINARY', '/d', '0300112233445566778899AA', '/f'])
  assert.deepEqual(registry.readApproval(), { exists: true, data: '0300112233445566778899AA' })
  assert.equal(registry.removeApproval(), true)
  assert.deepEqual(registry.readApproval(), { exists: false, data: null })
  assert.equal(registry.removeApproval(), false)

  const untouched = reg(['query', qualified, '/v', 'Unrelated'])
  assert.match(untouched, /keep-me/)
  assert.match(reg(['query', approvedQualified, '/v', 'UnrelatedApproved']), /REG_BINARY\s+01020304/i)
  const values = reg(['query', qualified]).split(/\r?\n/).filter(line => /REG_SZ/.test(line))
  assert.equal(values.length, 1)
  assert.doesNotMatch(values[0], new RegExp(VALUE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})
