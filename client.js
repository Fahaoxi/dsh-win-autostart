/**
 * Browser companion: one switch under Settings → General.
 * It only talks to the Host through configForms, so the browser never touches
 * the Windows registry and needs no Node.js APIs.
 */
window.__ModuleLoader__.load({
  id: '@fahaoxi/dsh-win-autostart',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const CSS = [
      '.dsh-win-autostart-row{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
      '.dsh-win-autostart-copy{min-width:0}',
      '.dsh-win-autostart-title{font-size:14px;line-height:20px}',
      '.dsh-win-autostart-description{margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-win-autostart-notice{margin-top:4px;font-size:12px;line-height:18px}',
      '.dsh-win-autostart-notice[data-tone="success"]{color:var(--dsw-alias-state-success-primary)}',
      '.dsh-win-autostart-notice[data-tone="error"]{color:var(--dsw-alias-label-error)}',
      '.dsh-win-autostart-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;margin-top:2px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}',
      '.dsh-win-autostart-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}',
      '.dsh-win-autostart-switch:disabled{cursor:default;opacity:.5}',
      '.dsh-win-autostart-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '.dsh-win-autostart-thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb);transition:transform 120ms ease,background-color 120ms ease}',
      '.dsh-win-autostart-switch[aria-checked="true"] .dsh-win-autostart-thumb{transform:translateX(16px);background:var(--dsw-alias-label-primary-foreground)}',
    ].join('')

    const en = {
      title: 'Start DeepSeek Harness at sign-in',
      description: 'Launches DSH Desktop automatically when you sign in to this Windows account. Takes effect at your next sign-in.',
      saved: 'Saved. Autostart has been updated.',
      failed: 'Could not save this setting. Check the DSH logs for details.',
    }
    const zh = {
      title: '开机自动启动 DeepSeek Harness',
      description: '登录当前 Windows 账户后自动启动 DSH Desktop，下次登录 Windows 时生效。',
      saved: '已保存，开机自启设置已更新。',
      failed: '设置未保存，请查看 DSH 日志了解原因。',
    }

    const LOCALE = 'settings.winAutostart'
    const NAMESPACE = 'dsh-win-autostart'

    function AutostartRow({ useForm, setEnabled, t }) {
      const form = useForm(value => value)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const mounted = React.useRef(true)
      React.useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const enabled = form.value?.enabled === true
      const disabled = busy || form.status !== 'ready' || !form.writable

      const onChange = React.useCallback(next => {
        if (busy) return
        setBusy(true)
        setNotice(null)
        Promise.resolve()
          .then(() => setEnabled(next))
          .then(accepted => { if (mounted.current) setNotice(accepted ? 'success' : 'failed') })
          .catch(() => { if (mounted.current) setNotice('failed') })
          .finally(() => { if (mounted.current) setBusy(false) })
      }, [busy, setEnabled])

      return h('div', { className: 'dsh-win-autostart-row' },
        h('style', null, CSS),
        h('div', { className: 'dsh-win-autostart-copy' },
          h('div', { className: 'dsh-win-autostart-title' }, t('title')),
          h('div', { className: 'dsh-win-autostart-description' }, t('description')),
          notice === null ? null : h('div', {
            className: 'dsh-win-autostart-notice',
            'data-tone': notice === 'success' ? 'success' : 'error',
            role: notice === 'success' ? 'status' : 'alert',
          }, t(notice))),
        h('button', {
          type: 'button',
          role: 'switch',
          className: 'dsh-win-autostart-switch',
          'aria-checked': enabled ? 'true' : 'false',
          'aria-label': t('title'),
          'aria-busy': busy ? 'true' : 'false',
          disabled,
          title: t('title'),
          onClick: () => onChange(!enabled),
        }, h('span', { className: 'dsh-win-autostart-thumb' })))
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(LOCALE, { en, zh }))
        const form = ctx.configForms.get(NAMESPACE)
        const face = () => ({
          hooks: { form },
          setEnabled: enabled => form.set('enabled', enabled),
        })
        ctx.effect(() => ctx.configForms.whileServed([NAMESPACE], () =>
          ctx.slots.inject('settings.general.group.data.item', () =>
            ctx.slots.register({
              name: 'settings.general.group.data.item',
              id: NAMESPACE,
              order: 95,
              locale: LOCALE,
              inject: face,
            }, AutostartRow))))
      },
    }
  },
})
