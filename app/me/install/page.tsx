import Link from 'next/link'
import { crewContext } from '@/lib/crew'
import type { Key } from '@/lib/i18n'

export const dynamic = 'force-dynamic'

// Step by step: put the app on the phone's home screen (iPhone Safari, Android Chrome).
export default async function Install() {
  const { t } = await crewContext()
  const steps = (keys: Key[]) => <ol className="crew-steps">{keys.map(k => <li key={k}>{t[k]}</li>)}</ol>
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['me.install']}</h1>
      <p className="cap">{t['install.sub']}</p>
      <div className="admin-card"><p className="rowlabel">🍎 {t['install.iphone']}</p>{steps(['install.i1', 'install.i2', 'install.i3', 'install.i4'])}</div>
      <div className="admin-card"><p className="rowlabel">🤖 {t['install.android']}</p>{steps(['install.a1', 'install.a2', 'install.a3', 'install.a4'])}</div>
    </div>
  )
}
