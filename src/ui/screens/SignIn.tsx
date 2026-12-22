import { useState } from 'react'
import { useAction, useLang, useSlow } from '../app-context'
import { Button, ErrorLine, Note, TextField } from '../kit'
import { remote } from '../../data/remote'
import { requestSync } from '../../data/sync'
import { AppError } from '../../domain/errors'

export function SignIn() {
  const { t } = useLang()
  const { busy, error, run } = useAction(t)
  const [phone, setPhone] = useState('+255')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const slow = useSlow(busy)
  if (!remote) return <Note>{t('sync.no_server')}</Note>
  const attempt = (work: () => Promise<unknown>) => run(() => work().catch(() => { throw new AppError('sign_in') }))
  const clean = phone.replace(/[\s-]/g, '')
  return <form onSubmit={(e) => {
    e.preventDefault()
    if (!sent) void attempt(() => remote!.requestCode(clean)).then((ok) => ok && setSent(true))
    else void attempt(() => remote!.verifyCode(clean, code.trim())).then((ok) => ok && requestSync())
  }}>
    <p className="hint">{t('sync.first_note')}</p>
    <TextField type="tel" autoComplete="tel" label={t('f.phone')} hint={t('sync.phone_help')} value={phone} onChange={(v) => { setPhone(v); setSent(false) }} />
    {sent && <TextField autoComplete="one-time-code" label={t('sync.code')} value={code} onChange={setCode} />}
    {slow && <Note tone="warn">{t('app.slow')}</Note>}
    <ErrorLine text={error} /><Button type="submit" kind="primary" disabled={busy}>{sent ? t('sync.verify') : t('sync.send_code')}</Button>
  </form>
}
