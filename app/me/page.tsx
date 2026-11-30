import PendingIcon from '../_components/PendingIcon'
import Link from 'next/link'
import { TabIcon } from '../_components/icons'

const ICO: Record<string, string> = { '/me/schedule': '/team', '/me/attendance': '/team/history', '/me/leave': '/hr', '/me/requests': '/claims', '/me/install': '/hub' }
import { GRANTABLE_TABS, levelName, showsTab } from '@/lib/access'
import { crewContext } from '@/lib/crew'
import { teamBalances } from '@/lib/hr/leave-board'
import { supabase } from '@/lib/supabase'
import { LanguagePicker, SignOut } from './MeForms'

export const dynamic = 'force-dynamic'

// Tabs already on the crew bar or on Home; "More for you" lists anything else they may open.
const ON_BAR = ['/', '/clock', '/chat', '/tasks', '/me', '/scan', '/docs', '/hr', '/account']

// Me, like Escor: profile card, Work (schedule, attendance, claims),
// this phone (Add to Home Screen), language, extra tabs, sign out.
export default async function Me() {
  const { user, t } = await crewContext()
  const [{ data: person }, photo] = await Promise.all([
    supabase.from('hr_people').select('phone, position').eq('user_id', user.id).maybeSingle(),
    user.photo_path ? supabase.storage.from('vault').createSignedUrl(user.photo_path, 3600).then(r => r.data?.signedUrl ?? null) : Promise.resolve(null),
  ])
  // Annual leave left this year, for the My leave row.
  const year = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4))
  const left = person ? await teamBalances(year, `${year}-01-01`).then(bs => bs.find(b => b.person.userId === user.id)?.left ?? null).catch(() => null) : null
  const extra = GRANTABLE_TABS.filter(tab => !ON_BAR.includes(tab.href) && showsTab(user, tab.href))
  const row = (href: string, ico: string, title: string, sub: string, soon = false) => (
    soon ? (
      <div key={href} className="sb-card team-row crew-off" aria-disabled="true">
        <span className="sb-ico hm-ico" aria-hidden="true"><PendingIcon><TabIcon href={ICO[href] ?? href} size={19} /></PendingIcon></span>
        <span style={{ flex: 1 }}><span className="doc-title" style={{ display: 'block' }}>{title}</span><span className="cap">{sub}</span></span>
        <span className="bn-soon">{t['nav.soon']}</span>
      </div>
    ) : (
      <Link key={href} href={href} className="sb-card team-row">
        <span className="sb-ico hm-ico" aria-hidden="true"><PendingIcon><TabIcon href={ICO[href] ?? href} size={19} /></PendingIcon></span>
        <span style={{ flex: 1 }}><span className="doc-title" style={{ display: 'block' }}>{title}</span>{sub ? <span className="cap">{sub}</span> : null}</span>
        <span aria-hidden="true">›</span>
      </Link>
    )
  )
  return (
    <div className="doc-page">
      <h1 className="ph">{t['nav.me']}</h1>
      <Link href="/me/profile" className="sb-card team-row crew-me">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photo ? <img className="crew-avatar" src={photo} alt="" /> : <span className="crew-avatar">{user.name.slice(0, 1).toUpperCase()}</span>}
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="doc-title" style={{ display: 'block' }}>{user.name}</span>
          <span className="cap" style={{ display: 'block' }}>{levelName(user.role)}{person?.position ? ` · ${person.position}` : ''}</span>
          <span className="cap" style={{ display: 'block' }}>{user.email}{person?.phone ? ` · ${person.phone}` : ''}</span>
          <span className="cap" style={{ display: 'block', color: 'var(--clay-deep)' }}>{t['me.edit']}</span>
        </span>
      </Link>

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['me.work']}</p>
      {row('/me/schedule', '', t['me.schedule'], t['me.scheduleSub'])}
      {row('/me/attendance', '', t['me.attendance'], t['me.attendanceSub'])}
      {row('/me/leave', '', t['leave.title'], left != null ? `${t['leave.left']}: ${left} ${t['leave.days']}` : t['leave.apply'])}
      {row('/me/requests', '', t['me.requests'], t['me.requestsSub'])}

      {extra.length ? (
        <>
          <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['me.more']}</p>
          {extra.map(tab => row(tab.href, '', tab.label, ''))}
        </>
      ) : null}

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['me.device']}</p>
      {row('/me/install', '', t['me.install'], t['me.installSub'])}

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['me.language']}</p>
      <LanguagePicker t={t} lang={user.lang ?? 'en'} />

      <div style={{ margin: '24px 0 8px' }}><SignOut t={t} /></div>
    </div>
  )
}
