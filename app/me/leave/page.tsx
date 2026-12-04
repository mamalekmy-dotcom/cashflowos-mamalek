import Link from 'next/link'
import { crewContext, dayLabel } from '@/lib/crew'
import { datesBetween } from '@/lib/hr/rules'
import { people, requestsBetween, teamBalances, AL } from '@/lib/hr/leave-board'
import type { Key } from '@/lib/i18n'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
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
  // Waiting for approval + approval history: every request of mine this year and next,
  // any status, with who decided and when.
  const [{ data: all }, { data: types }, { data: adjRows }] = await Promise.all([
    supabase.from('hr_leave_requests').select('id, leave_type, start_date, end_date, days, status, reason, created_at, created_by, decided_by, decided_at, decision_note')
      .eq('person_id', me.id).gte('end_date', `${year}-01-01`).order('start_date', { ascending: false }),
    supabase.from('hr_leave_types').select('code, name'),
    // Days the owner added or took away (with the reason), shown so nothing changes silently.
    supabase.from('hr_leave_ledger').select('id, leave_type, delta, note, created_at, created_by').eq('person_id', me.id).eq('year', year).eq('kind', 'adjustment').order('created_at', { ascending: false }),
  ])
  const rows = (all ?? []) as any[]
  const adjustments = (adjRows ?? []) as any[]
  const deciders = [...new Set([...rows.map(r => r.decided_by), ...rows.map(r => r.created_by), ...adjustments.map(a => a.created_by)].filter(Boolean))]
  const { data: us } = deciders.length ? await supabase.from('app_users').select('id, name').in('id', deciders) : { data: [] }
  const who: Record<number, string> = Object.fromEntries(((us ?? []) as any[]).map(u => [u.id, String(u.name).split(' ')[0]]))
  const tn: Record<string, string> = Object.fromEntries(((types ?? []) as any[]).map(x => [x.code, x.name]))
  const typeName = (c: string) => (c === AL ? t['leave.annual'] : tn[c] ?? c)
  const dates = (r: any) => r.start_date === r.end_date ? dayLabel(r.start_date, user.lang) : `${dayLabel(r.start_date, user.lang)} – ${dayLabel(r.end_date, user.lang)}`
  const waiting = rows.filter(r => r.status === 'pending').sort((a, c) => a.start_date.localeCompare(c.start_date))
  const history = rows.filter(r => r.status !== 'pending').sort((a, c) => String(c.decided_at ?? c.start_date).localeCompare(String(a.decided_at ?? a.start_date)))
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
      <p className="rowlabel" style={{ margin: '18px 0 8px' }}>{t['leave.waitingTitle']} ({waiting.length})</p>
      {waiting.length ? waiting.map(r => (
        <div key={r.id} className="sb-card team-row">
          <span style={{ flex: 1 }}>
            <span className="doc-title" style={{ display: 'block' }}>{dates(r)}</span>
            <span className="cap">{r.days} {t['leave.days']} · {typeName(r.leave_type)}{r.reason ? ` · ${r.reason}` : ''}</span>
            <span className="cap" style={{ display: 'block' }}>{t['leave.sentOn']} {dayLabel(String(r.created_at).slice(0, 10), user.lang)}</span>
          </span>
          <span className="pill pending">{t['leave.pending']}</span>
        </div>
      )) : <p className="cap">{t['leave.nothingWaiting']}</p>}

      <p className="rowlabel" style={{ margin: '18px 0 8px' }}>{t['leave.historyTitle']}</p>
      {history.length ? history.map(r => (
        <div key={r.id} className="sb-card team-row">
          <span style={{ flex: 1 }}>
            <span className="doc-title" style={{ display: 'block' }}>{dates(r)}</span>
            <span className="cap">{r.days} {t['leave.days']} · {typeName(r.leave_type)}{r.reason && !String(r.reason).startsWith('Imported') ? ` · ${r.reason}` : ''}</span>
            <span className="cap" style={{ display: 'block' }}>
              {String(r.reason ?? '').startsWith('Imported') ? t['leave.fromTracker']
                : `${t[`leave.${r.status}` as Key] ?? r.status}${r.decided_by && who[r.decided_by] ? ` ${t['leave.by']} ${who[r.decided_by]}` : ''}${r.decided_at ? ` · ${dayLabel(String(r.decided_at).slice(0, 10), user.lang)}` : ''}`}
            </span>
            {r.created_by && r.created_by !== user.id && who[r.created_by] ? <span className="cap" style={{ display: 'block' }}>{t['leave.addedBy']} {who[r.created_by]}</span> : null}
            {r.decision_note && r.decision_note !== 'Added by the owner' ? <span className="cap" style={{ display: 'block' }}>“{r.decision_note}”</span> : null}
          </span>
          <span className={`pill ${PILL[r.status] ?? ''}`}>{t[`leave.${r.status}` as Key] ?? r.status}</span>
        </div>
      )) : <p className="cap">{t['leave.none']}</p>}

      {adjustments.length ? (
        <>
          <p className="rowlabel" style={{ margin: '18px 0 8px' }}>{t['leave.adjustTitle']}</p>
          {adjustments.map(a => (
            <div key={a.id} className="sb-card team-row">
              <span style={{ flex: 1 }}>
                <span className="doc-title" style={{ display: 'block' }}>{Number(a.delta) > 0 ? '+' : ''}{Number(a.delta)} {t['leave.days']} · {typeName(a.leave_type)}</span>
                <span className="cap">{a.note}{a.created_by && who[a.created_by] ? ` · ${t['leave.by']} ${who[a.created_by]}` : ''} · {dayLabel(String(a.created_at).slice(0, 10), user.lang)}</span>
              </span>
            </div>
          ))}
        </>
      ) : null}
    </div>
  )
}
