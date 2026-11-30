import Link from 'next/link'
import { FLAG_LABEL, hoursText, timeText } from '@/lib/clock'
import { crewContext, dayLabel, monthLabel, monthPunches, ymShift } from '@/lib/crew'
import { todayISO } from '@/lib/records'

export const dynamic = 'force-dynamic'

const KIND_ICON: Record<string, string> = { in: '▶', out: '■', break_out: '☕', break_in: '↩' }

// My Attendance, like Escor: the month's total hours and working days, then each day's punches.
export default async function Attendance({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { user, t } = await crewContext()
  const today = todayISO()
  const m = (await searchParams).m
  const month = /^\d{4}-\d{2}$/.test(m ?? '') && m! <= today.slice(0, 7) ? m! : today.slice(0, 7)
  const { days, minutes } = await monthPunches(user.id, month)
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['me.attendance']}</h1>
      <div className="card-head" style={{ margin: '6px 0 10px' }}>
        <Link className="btn ghost" href={`/me/attendance?m=${ymShift(month, -1)}`} aria-label="Previous month">‹</Link>
        <span className="doc-title">{monthLabel(month, user.lang)}</span>
        {month < today.slice(0, 7) ? <Link className="btn ghost" href={`/me/attendance?m=${ymShift(month, 1)}`} aria-label="Next month">›</Link> : <span style={{ width: 40 }} />}
      </div>
      <div className="grid" style={{ marginBottom: 12 }}>
        <div className="stat"><p className="l">{t['home.hours']}</p><p className="v">{hoursText(minutes)}</p></div>
        <div className="stat"><p className="l">{t['home.days']}</p><p className="v">{days.length}</p></div>
      </div>
      {days.length ? days.map(d => {
        const flags = [...new Set(d.punches.flatMap(p => p.flags ?? []))]
        return (
          <div key={d.day} className="sb-card team-row">
            <span style={{ flex: 1 }}>
              <span className="doc-title" style={{ display: 'block' }}>{dayLabel(d.day, user.lang)}</span>
              <span className="cap">{d.punches.map(p => `${KIND_ICON[p.kind] ?? ''} ${timeText(p.punched_at)}`).join('   ')}</span>
              {flags.length ? <span style={{ display: 'block', marginTop: 4 }}>{flags.map(f => <span key={f} className="pill overdue" style={{ marginRight: 4 }}>{FLAG_LABEL[f] ?? f}</span>)}</span> : null}
            </span>
            <strong>{hoursText(d.minutes)}</strong>
          </div>
        )
      }) : <div className="empty"><p>{t['att.none']}</p><p className="cap">{t['att.hoursNote']}</p></div>}
    </div>
  )
}
