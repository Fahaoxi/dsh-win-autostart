/**
 * DSH Host plugin: keep the Windows per-user Run entry in sync with the
 * `enabled` switch stored in the active DSH profile.
 */
import z from '@deepseek-ai/schemastery'
import {
  KEY_OVERRIDE,
  VALUE_NAME,
  createRegistry,
  reconcileAutostart,
} from './lib/autostart.js'

export const name = 'dsh-win-autostart'

/** The switch is volatile so DSH applies it without restarting the Host. */
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
})

/**
 * Register the autostart reconciliation.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ enabled: { get(): boolean } }} config
 */
export function apply(ctx, config) {
  if (process.platform !== 'win32') {
    ctx.logger.warn('[dsh-win-autostart] Windows only; no startup entry was changed.')
    return
  }

  const registry = createRegistry({ key: process.env[KEY_OVERRIDE] || undefined })
  let reverting = false

  const revertSwitch = () => {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber?.entry
    if (!editor || !entry) {
      ctx.logger.error('[dsh-win-autostart] The switch could not be rolled back. Disable it manually in Settings.')
      return
    }
    reverting = true
    Promise.resolve()
      .then(() => editor.edit(entry, current => ({ ...current, enabled: false })))
      .catch((error) => {
        ctx.logger.error(`[dsh-win-autostart] The switch could not be rolled back: ${error?.message ?? error}`)
      })
      .finally(() => { reverting = false })
  }

  const sync = (reason) => {
    const enabled = config.enabled.get() === true
    try {
      const result = reconcileAutostart({ enabled, registry })
      if (result.action === 'added' || result.action === 'updated') {
        ctx.logger.info(`[dsh-win-autostart] Autostart is on. Windows will launch ${result.executable} at sign-in.`)
      } else if (result.action === 'approved') {
        ctx.logger.info(`[dsh-win-autostart] Autostart is on. Restored Windows startup approval for ${result.executable}.`)
      } else if (result.action === 'removed' || result.action === 'cleaned') {
        ctx.logger.info('[dsh-win-autostart] Autostart is off. The plugin startup entry and approval were removed.')
      } else if (reason === 'startup' && enabled) {
        ctx.logger.info(`[dsh-win-autostart] Autostart is on and already configured for ${result.executable}.`)
      }
    } catch (error) {
      const detail = error?.message ?? String(error)
      ctx.logger.error(`[dsh-win-autostart] Could not update autostart: ${detail}`)
      if (enabled) revertSwitch()
    }
  }

  // Loader emits this after a volatile field changes; a saved switch takes
  // effect immediately and a restarted Host replays its saved value here.
  ctx.on('loader/volatile-update', () => { sync('update') })
  sync('startup')
}
