import PendingIcon, { Spinner } from '../_components/PendingIcon'
import { Suspense } from 'react'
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
import { BarChart3, Boxes, CalendarDays, ChevronRight, ClipboardList, FileText, FolderOpen, History, LayoutGrid, ScanLine, Truck, Users } from 'lucide-react'

export const dynamic = 'force-dynamic'

// Crew Home, like Escor: the punch dial, today's shift with who else is on, my punch
// report for the month, and the outlet tiles (scan a bill, Doc Center).
// Owners go to the Attendance tab instead.
export default async function Home() {
  const { user, t } = await crewContext()
  if (user.role === 'owner') redirect('/overview?tab=attendance')
  const today = todayISO()

  // Only what the dial needs is waited for; the rest loads on its own below.
  const [{ data: recent }, [todayRow]] = await Promise.all([
    supabase.from('punches').select('kind, punched_at').eq('user_id', user.id).gte('punched_at', new Date(Date.now() - 36 * 3_600_000).toISOString()).order('punched_at'),
    weekRoster(user.id, today, 1),
  ])
  const now = stateOf(recent ?? [])
  const shiftPunches = now.shiftStart ? (recent ?? []).filter(p => p.punched_at >= now.shiftStart!) : []
  const manager = user.role === 'manager'

  return (
    <div className="clock-page">
      <section className="crew-head">
        <div className="hm-top">
          <span>{user.name.split(' ')[0]}</span>
          {manager ? <Link href="/hub" className="crew-hub"><LayoutGrid size={15} strokeWidth={1.8} aria-hidden="true" /> {t['mgr.hub']}</Link>
            : <span>{new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>}
        </div>
        <PunchDial t={t} state={now.state} since={now.since} shiftPunches={shiftPunches} breakAllowance={breakAllowance(todayRow?.shift ?? null)} />
        <div className="crew-shift">
          <span className="crew-shift-l">{t['home.todayShift']}</span>
          {todayRow?.shift ? (
            <>
              <b>{todayRow.code} · {shiftText(todayRow.shift)}</b>
              <span className="crew-shift-l">{t['home.with']}: {todayRow.mates.length ? todayRow.mates.join(', ') : t['home.justYou']}</span>
            </>
          ) : <b>{t['home.noShift']}</b>}
        </div>
      </section>

      <Suspense fallback={<div className="hm-skel"><Spinner size={16} /> {t['home.punchReport']}…</div>}>
        <PunchReport userId={user.id} month={today.slice(0, 7)} t={t} />
      </Suspense>

      {manager ? (
        <Suspense fallback={<div className="hm-skel"><Spinner size={16} /> {t['mgr.glance']}…</div>}>
          <GlanceSection today={today} t={t} />
        </Suspense>
      ) : null}
      {manager ? (
        <Link href="/team" className="hm-row">
          <span className="hm-ico"><PendingIcon><Users size={19} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
          <span className="hm-text">{t['mgr.talent']}<small>{t['mgr.talentSub']}</small></span>
          <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
        </Link>
      ) : null}

      <p className="rowlabel" style={{ margin: '16px 0 8px' }}>{t['home.outlet']}</p>
      <div className="crew-tiles">
        {manager ? (
          <>
            <Link href="/" className="crew-tile"><span className="hm-ico"><PendingIcon><BarChart3 size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.reports']}</Link>
            <Link href="/suppliers" className="crew-tile"><span className="hm-ico"><PendingIcon><Truck size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.suppliers']}</Link>
            <Link href="/approvals" className="crew-tile"><span className="hm-ico"><PendingIcon><FileText size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.bills']}</Link>
            <Link href="/team" className="crew-tile"><span className="hm-ico"><PendingIcon><CalendarDays size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.roster']}</Link>
            <Link href="/stock" className="crew-tile"><span className="hm-ico"><PendingIcon><Boxes size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.stock']}</Link>
            <Link href="/count" className="crew-tile"><span className="hm-ico"><PendingIcon><ClipboardList size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.count']}</Link>
          </>
        ) : null}
        {!manager && accessLevel(user, '/count') === 'edit' ? <Suspense fallback={null}><CountTile userId={user.id} today={today} t={t} /></Suspense> : null}
        <Link href="/scan" className="crew-tile"><span className="hm-ico"><PendingIcon><ScanLine size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['home.scanBill']}</Link>
        <Link href="/docs" className="crew-tile"><span className="hm-ico"><PendingIcon><FolderOpen size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['home.docs']}</Link>
      </div>
    </div>
  )
}

async function PunchReport({ userId, month, t }: { userId: number; month: string; t: Dict }) {
  const report = await monthPunches(userId, month)
  return (
    <Link href="/me/attendance" className="hm-row">
      <span className="hm-ico"><PendingIcon><History size={19} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
      <span className="hm-text">{t['home.punchReport']}<small>{t['home.hours']}: {hoursText(report.minutes)} · {t['home.days']}: {report.days.length}</small></span>
      <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
    </Link>
  )
}

// Count day (last day of the month, into the first week): a Stock count tile for crew who have it.
async function CountTile({ userId, today, t }: { userId: number; today: string; t: Dict }) {
  if (!(await countMonthFor(userId, today))) return null
  return <Link href="/count" className="crew-tile"><span className="hm-ico"><PendingIcon><ClipboardList size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>{t['mgr.count']}</Link>
}

async function GlanceSection({ today, t }: { today: string; t: Dict }) {
  return <ManagerGlance g={await glance(today)} t={t} />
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
          <span className="cap">{t['mgr.sales']}{g.lastWeek != null ? ` · ${t['mgr.vsLastWeek']} ${rm(g.lastWeek)}` : ''}{diff != null ? ` (${diff >= 0 ? '+' : '−'}${Math.abs(diff).toFixed(0)}%)` : ''}</span>
        </Link>
      </div>
      <p className="cap" style={{ margin: '10px 0 2px' }}><strong><i className="dot ok" /> {t['mgr.on']}:</strong> {list(g.on)}</p>
      {g.onBreak.length ? <p className="cap" style={{ margin: '2px 0' }}><strong><i className="dot wait" /> {t['mgr.break']}:</strong> {list(g.onBreak)}</p> : null}
      <p className="cap" style={{ margin: '2px 0' }}><strong><i className="dot bad" /> {t['mgr.late']}:</strong> {list(g.late)}</p>
      {g.notYet.length ? <p className="cap" style={{ margin: '2px 0' }}><strong><i className="dot" /> {t['mgr.notYet']}:</strong> {list(g.notYet)}</p> : null}
    </section>
  )
}
