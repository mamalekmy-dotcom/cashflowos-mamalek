import Link from 'next/link'
import { redirect } from 'next/navigation'
import { breakAllowance, hoursText, stateOf } from '@/lib/clock'
import { crewContext, monthPunches, shiftText, weekRoster } from '@/lib/crew'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import PunchDial from './PunchDial'

export const dynamic = 'force-dynamic'

// Crew Home, like Escor: the punch dial, today's shift with who else is on, my punch
// report for the month, and the outlet tiles (scan a bill, Doc Center).
// Owners go to the Attendance tab instead.
export default async function Home() {
  const { user, t } = await crewContext()
  if (user.role === 'owner') redirect('/?tab=attendance')
  const today = todayISO()

  const [{ data: recent }, [todayRow], report] = await Promise.all([
    supabase.from('punches').select('kind, punched_at').eq('user_id', user.id).gte('punched_at', new Date(Date.now() - 36 * 3_600_000).toISOString()).order('punched_at'),
    weekRoster(user.id, today, 1),
    monthPunches(user.id, today.slice(0, 7)),
  ])
  const now = stateOf(recent ?? [])
  const shiftPunches = now.shiftStart ? (recent ?? []).filter(p => p.punched_at >= now.shiftStart!) : []

  return (
    <div className="clock-page">
      <PunchDial t={t} state={now.state} since={now.since} shiftPunches={shiftPunches} breakAllowance={breakAllowance(todayRow?.shift ?? null)} />

      <section className="card crew-card">
        <p className="rowlabel" style={{ margin: 0 }}>{t['home.todayShift']}</p>
        {todayRow?.shift ? (
          <>
            <p className="crew-big">{todayRow.code} · {shiftText(todayRow.shift)}</p>
            <p className="cap" style={{ margin: 0 }}>{t['home.with']}: {todayRow.mates.length ? todayRow.mates.join(', ') : t['home.justYou']}</p>
          </>
        ) : <p className="crew-big" style={{ opacity: 0.6 }}>{t['home.noShift']}</p>}
      </section>

      <Link href="/me/attendance" className="sb-card team-row">
        <span className="sb-ico" aria-hidden="true">🕓</span>
        <span style={{ flex: 1 }}>
          <span className="doc-title" style={{ display: 'block' }}>{t['home.punchReport']}</span>
          <span className="cap">{t['home.hours']}: {hoursText(report.minutes)} · {t['home.days']}: {report.days.length}</span>
        </span>
        <span aria-hidden="true">›</span>
      </Link>

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['home.outlet']}</p>
      <div className="crew-tiles">
        <Link href="/scan" className="crew-tile"><span aria-hidden="true">📷</span>{t['home.scanBill']}</Link>
        <Link href="/docs" className="crew-tile"><span aria-hidden="true">📁</span>{t['home.docs']}</Link>
      </div>
    </div>
  )
}
