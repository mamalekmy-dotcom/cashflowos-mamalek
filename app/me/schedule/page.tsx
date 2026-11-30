import Link from 'next/link'
import { addDays, crewContext, dayLabel, shiftText, weekRoster } from '@/lib/crew'
import { todayISO } from '@/lib/records'

export const dynamic = 'force-dynamic'

// My Schedule, like Escor: Monday to Sunday, each day Off or the shift, and who's on with me.
export default async function Schedule({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const { user, t } = await crewContext()
  const today = todayISO()
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
  const offset = Math.max(-4, Math.min(4, Number((await searchParams).w) || 0))
  const days = await weekRoster(user.id, addDays(monday, offset * 7))
  const on = days.filter(d => d.shift).length
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['me.schedule']}</h1>
      <div className="card-head" style={{ margin: '6px 0 10px' }}>
        <Link className="btn ghost" href={`/me/schedule?w=${offset - 1}`}>{t['sched.prev']}</Link>
        <span className="cap">{dayLabel(days[0].day, user.lang)} – {dayLabel(days[6].day, user.lang)}</span>
        <Link className="btn ghost" href={`/me/schedule?w=${offset + 1}`}>{t['sched.next']}</Link>
      </div>
      {days.map(d => (
        <div key={d.day} className={`sb-card team-row${d.day === today ? ' crew-today' : ''}`}>
          <span style={{ width: 100, flex: 'none' }}>
            <span className="doc-title" style={{ display: 'block' }}>{dayLabel(d.day, user.lang)}</span>
            {d.day === today ? <span className="bn-soon">{t['sched.today']}</span> : null}
          </span>
          <span style={{ flex: 1 }}>
            {d.shift ? (
              <>
                <span className="doc-title" style={{ display: 'block' }}>{d.code} · {shiftText(d.shift)}</span>
                <span className="cap">{t['home.with']}: {d.mates.length ? d.mates.join(', ') : t['home.justYou']}</span>
              </>
            ) : <span className="cap">{t['sched.off']}</span>}
          </span>
        </div>
      ))}
      <p className="cap" style={{ marginTop: 10 }}>{t['sched.week']}: {on} {t['sched.on']} · {7 - on} {t['sched.offCount']}</p>
    </div>
  )
}
