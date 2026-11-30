import Link from 'next/link'
import { redirect } from 'next/navigation'
import { breakAllowance, hoursText, stateOf } from '@/lib/clock'
import { crewContext, monthPunches, shiftText, weekRoster } from '@/lib/crew'
import { rm, todayISO } from '@/lib/records'
import { accessLevel } from '@/lib/access'
import { countMonthFor } from '@/lib/stock-count'
import type { Dict } from '@/lib/i18n'
import { glance, type Glance } from '@/lib/manager'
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
  const manager = user.role === 'manager'
  // Count day (last day of the month, into the first week): a Stock count tile for crew who have it.
  const countOpen = accessLevel(user, '/count') === 'edit' && Boolean(await countMonthFor(user.id, today))
  const g = manager ? await glance(today) : null

  return (
    <div className="clock-page">
      {manager ? <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}><Link href="/hub" className="btn ghost">▦ {t['mgr.hub']}</Link></div> : null}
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

      {g ? <ManagerGlance g={g} t={t} /> : null}
      {manager ? (
        <Link href="/team" className="sb-card team-row">
          <span className="sb-ico" aria-hidden="true">👥</span>
          <span style={{ flex: 1 }}>
            <span className="doc-title" style={{ display: 'block' }}>{t['mgr.talent']}</span>
            <span className="cap">{t['mgr.talentSub']}</span>
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      ) : null}

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['home.outlet']}</p>
      <div className="crew-tiles">
        {manager ? (
          <>
            <Link href="/" className="crew-tile"><span aria-hidden="true">📊</span>{t['mgr.reports']}</Link>
            <Link href="/suppliers" className="crew-tile"><span aria-hidden="true">🚚</span>{t['mgr.suppliers']}</Link>
            <Link href="/approvals" className="crew-tile"><span aria-hidden="true">🧾</span>{t['mgr.bills']}</Link>
            <Link href="/team" className="crew-tile"><span aria-hidden="true">🗓️</span>{t['mgr.roster']}</Link>
            <Link href="/stock" className="crew-tile"><span aria-hidden="true">📦</span>{t['mgr.stock']}</Link>
            <Link href="/count" className="crew-tile"><span aria-hidden="true">🧮</span>{t['mgr.count']}</Link>
          </>
        ) : null}
        {!manager && countOpen ? <Link href="/count" className="crew-tile"><span aria-hidden="true">🧮</span>{t['mgr.count']}</Link> : null}
        <Link href="/scan" className="crew-tile"><span aria-hidden="true">📷</span>{t['home.scanBill']}</Link>
        <Link href="/docs" className="crew-tile"><span aria-hidden="true">📁</span>{t['home.docs']}</Link>
      </div>
    </div>
  )
}

// Manager only: who's on / late, sales so far vs last week, bills and OT waiting.
function ManagerGlance({ g, t }: { g: Glance; t: Dict }) {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : t['mgr.none'])
  const diff = g.sales != null && g.lastWeek ? ((g.sales - g.lastWeek) / g.lastWeek) * 100 : null
  return (
    <section className="card crew-card">
      <p className="rowlabel" style={{ margin: '0 0 8px' }}>{t['mgr.glance']}</p>
      <div className="glance-grid">
        <Link href="/approvals" className="glance-tile"><span className="v">{g.bills}</span><span className="cap">{t['mgr.bills']}</span></Link>
        <Link href="/team?tab=ot" className="glance-tile"><span className="v">{g.ot}</span><span className="cap">{t['mgr.ot']}</span></Link>
        <Link href="/" className="glance-tile wide">
          <span className="v">{g.sales != null ? rm(g.sales) : '—'}</span>
          <span className="cap">{t['mgr.sales']}{g.lastWeek != null ? ` · ${t['mgr.vsLastWeek']} ${rm(g.lastWeek)}` : ''}{diff != null ? ` (${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(0)}%)` : ''}</span>
        </Link>
      </div>
      <p className="cap" style={{ margin: '10px 0 2px' }}><strong>🟢 {t['mgr.on']}:</strong> {list(g.on)}</p>
      {g.onBreak.length ? <p className="cap" style={{ margin: '2px 0' }}><strong>☕ {t['mgr.break']}:</strong> {list(g.onBreak)}</p> : null}
      <p className="cap" style={{ margin: '2px 0' }}><strong>🔴 {t['mgr.late']}:</strong> {list(g.late)}</p>
      {g.notYet.length ? <p className="cap" style={{ margin: '2px 0' }}><strong>⏳ {t['mgr.notYet']}:</strong> {list(g.notYet)}</p> : null}
    </section>
  )
}
