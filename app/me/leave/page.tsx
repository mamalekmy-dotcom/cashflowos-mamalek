import Link from 'next/link'
import { crewContext, dayLabel } from '@/lib/crew'
import { datesBetween } from '@/lib/hr/rules'
import { people, requestsBetween, teamBalances, AL } from '@/lib/hr/leave-board'
import type { Key } from '@/lib/i18n'
import { todayISO } from '@/lib/records'
import LeaveApplyForm from './LeaveApplyForm'

export const dynamic = 'force-dynamic'

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const PILL: Record<string, string> = { pending: 'pending', approved: 'approved', rejected: 'rejected', cancelled: 'nurture' }

// My leave: annual leave left this year, apply (with my department's taken days shown,
// no names), and my requests with their status.
export default async function MyLeave() {
  const { user, t } = await crewContext()
  const today = todayISO()
  const year = Number(today.slice(0, 4))
  const ppl = await people()
  const me = ppl.find(p => p.userId === user.id)
  if (!me) {
    return (
      <div className="doc-page">
        <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
        <h1 className="ph">{t['leave.title']}</h1>
        <p className="login-error">{t['leave.noProfile']}</p>
      </div>
    )
  }
  const [balances, ahead, mine] = await Promise.all([
    teamBalances(year, today),
    requestsBetween(today, addDays(today, 130)),
    requestsBetween(`${year}-01-01`, `${year + 1}-12-31`),
  ])
  const b = balances.find(x => x.person.id === me.id)
  const teamOff: Record<string, number> = {}
  for (const r of ahead) {
    if (r.personId === me.id) continue
    if (ppl.find(p => p.id === r.personId)?.dept !== me.dept || me.dept === 'Other') continue
    for (const d of datesBetween(r.start, r.end)) teamOff[d] = (teamOff[d] ?? 0) + 1
  }
  const myReqs = mine.filter(r => r.personId === me.id).sort((a, c) => c.start.localeCompare(a.start))
  const myDays: Record<string, string> = {}
  for (const r of myReqs) if (r.status === 'approved' || r.status === 'pending') for (const d of datesBetween(r.start, r.end)) myDays[d] = r.status
  // requestsBetween only returns live requests; that's what crew need to see.
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['leave.title']}</h1>
      <div className="stat" style={{ margin: '8px 0 14px' }}>
        <p className="l">{t['leave.left']} {year}</p>
        <p className="v">{b?.left ?? '—'}{b?.entitled != null ? <span className="cap"> {t['leave.of']} {b.entitled} {t['leave.days']}</span> : null}</p>
        {b?.waiting ? <p className="s">{b.waiting} {t['leave.days']} {t['leave.waitingDays']}</p> : null}
      </div>
      <LeaveApplyForm t={t} today={today} teamOff={teamOff} mine={myDays} left={b?.left ?? null} />
      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['leave.mine']}</p>
      {myReqs.length ? myReqs.filter(r => r.type === AL || r.status !== 'cancelled').map(r => (
        <div key={r.id} className="sb-card team-row">
          <span style={{ flex: 1 }}>
            <span className="doc-title" style={{ display: 'block' }}>{r.start === r.end ? dayLabel(r.start, user.lang) : `${dayLabel(r.start, user.lang)} – ${dayLabel(r.end, user.lang)}`}</span>
            <span className="cap">{r.days} {t['leave.days']}{r.reason && !r.reason.startsWith('Imported') ? ` · ${r.reason}` : ''}</span>
          </span>
          <span className={`pill ${PILL[r.status] ?? ''}`}>{t[`leave.${r.status}` as Key] ?? r.status}</span>
        </div>
      )) : <p className="cap">{t['leave.none']}</p>}
    </div>
  )
}
