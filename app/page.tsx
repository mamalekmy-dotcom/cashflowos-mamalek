import Link from 'next/link'
import { Suspense } from 'react'
import { CalendarCheck, ChevronRight, FileText, LayoutDashboard, Receipt, TrendingDown, TrendingUp, Users } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { costsUpTo, liveDay } from '@/lib/dashboard'
import { salesByDay, type DaySale } from '@/lib/home'
import { todayBoard } from '@/lib/attendance-board'
import { rm, todayISO } from '@/lib/records'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import PendingIcon, { Spinner } from './_components/PendingIcon'

export const dynamic = 'force-dynamic'

// Home (owners and managers): the clay header with today's sales, this month vs last
// month, the Food / Labour / Rent strip, then what needs action and who's on shift.
// Each part loads on its own: the page shows at once and a slow part (the live POS)
// says "Loading…" until it's ready. Every detail table lives under Reports.

const prevMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }
const daysIn = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(1)}%` : '–')
const short = (n: number) => (n >= 1000 ? `RM ${(n / 1000).toFixed(1)}k` : rm(n))

function running(rows: DaySale[], days: number): number[] {
  const by = new Map(rows.map(r => [Number(r.date.slice(8, 10)), r.nett]))
  const out: number[] = []
  let sum = 0
  for (let d = 1; d <= days; d++) { sum += by.get(d) ?? 0; out.push(sum) }
  return out
}

function SalesChart({ now, before, upTo, days }: { now: number[]; before: number[]; upTo: number; days: number }) {
  const W = 400, H = 96
  const max = Math.max(1, ...now.slice(0, upTo), ...before)
  const pts = (vals: number[], n: number) => vals.slice(0, n).map((v, i) => `${((i / (days - 1)) * W).toFixed(1)},${(H - 4 - (v / max) * (H - 10)).toFixed(1)}`).join(' ')
  return (
    <svg className="hm-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Sales this month against last month, running total">
      <polyline points={pts(before, before.length)} fill="none" stroke="currentColor" strokeOpacity=".55" strokeWidth="1.3" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      <polyline points={pts(now, upTo)} fill="none" stroke="currentColor" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

const Loading = ({ text }: { text: string }) => <div className="hm-skel"><Spinner size={16} /> {text}</div>

export default async function Home() {
  const user = await getCurrentUser()
  const today = todayISO()
  if (!supabaseConfigured) return <p className="cap">Database not connected.</p>
  const hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: 'numeric', hour12: false }))
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const dateText = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

  return (
    <div className="hm">
      <section className="hm-head">
        <div className="hm-top"><span>{hello}, {user?.name?.split(' ')[0] ?? 'there'}</span><span>{dateText}</span></div>
        <Suspense fallback={<><p className="hm-label">Today so far</p><p className="hm-sub" style={{ margin: '10px 0 70px' }}><Spinner size={15} /> Loading today&apos;s sales from the POS…</p></>}>
          <HeaderNumbers today={today} />
        </Suspense>
      </section>

      <Suspense fallback={<Loading text="Loading month, food, labour and rent…" />}>
        <Strip today={today} />
      </Suspense>

      <p className="hm-section">Needs your action</p>
      <Suspense fallback={<Loading text="Loading what needs you…" />}>
        <Actions />
      </Suspense>

      <p className="hm-section">Today</p>
      <Suspense fallback={<Loading text="Loading who's on shift…" />}>
        <Shift today={today} />
      </Suspense>
      <Link href="/overview" className="hm-row">
        <span className="hm-ico"><PendingIcon><LayoutDashboard size={19} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
        <span className="hm-text">Business overview<small>Sales, costs, daily ops, attendance and leave in detail</small></span>
        <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
      </Link>
    </div>
  )
}

async function HeaderNumbers({ today }: { today: string }) {
  const ym = today.slice(0, 7)
  const last = prevMonth(ym)
  const [live, lastWeekRow, thisRows, lastRows] = await Promise.all([
    liveDay(today).catch(() => ({ t: null, error: 'POS not reachable' })),
    supabase.from('daily_sales').select('net_sales').eq('sale_date', addDays(today, -7)).maybeSingle(),
    salesByDay(ym, today, null),
    salesByDay(last, `${last}-${String(daysIn(last)).padStart(2, '0')}`, null),
  ])
  const sales = live.t ? live.t.nett : null
  const lastWeek = lastWeekRow.data ? Number(lastWeekRow.data.net_sales) : null
  const rows = sales != null && !thisRows.some(r => r.date === today) ? [...thisRows, { date: today, nett: sales }] : thisRows
  const days = Math.max(daysIn(ym), daysIn(last))
  const dayNo = Number(today.slice(8, 10))
  const nowLine = running(rows, days)
  const lastLine = running(lastRows, daysIn(last))
  const sameDayLast = lastLine[Math.min(dayNo, lastLine.length) - 1] ?? 0
  const vsMonth = sameDayLast > 0 ? ((nowLine[dayNo - 1] - sameDayLast) / sameDayLast) * 100 : null
  const vsWeek = sales != null && lastWeek ? ((sales - lastWeek) / lastWeek) * 100 : null
  const weekday = new Date(`${today}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
  const Trend = (vsWeek ?? 0) >= 0 ? TrendingUp : TrendingDown
  return (
    <>
      <p className="hm-label">Today so far</p>
      <p className="hm-big">{sales != null ? rm(sales) : '–'}</p>
      <p className="hm-sub">
        {sales == null ? (live.error ?? 'POS not reachable')
          : vsWeek != null ? <><Trend size={15} strokeWidth={1.8} aria-hidden="true" /> {Math.abs(vsWeek).toFixed(1)}% {vsWeek >= 0 ? 'up' : 'down'} vs last {weekday}</>
          : `No sales saved for last ${weekday}`}
      </p>
      <SalesChart now={nowLine} before={lastLine} upTo={dayNo} days={days} />
      <div className="hm-legend">
        <span><i className="hm-solid" /> This month {short(nowLine[dayNo - 1] ?? 0)}</span>
        <span><i className="hm-dash" /> Last month {short(sameDayLast)} by day {dayNo}{vsMonth != null ? ` (${vsMonth >= 0 ? '+' : ''}${vsMonth.toFixed(1)}%)` : ''}</span>
      </div>
    </>
  )
}

async function Strip({ today }: { today: string }) {
  const costs = await costsUpTo(today, today)
  return (
    <>
      <Link href="/flr" className="hm-strip">
        <span><small>Month</small><b>{short(costs.netSales)}</b></span>
        <span><small>Food</small><b>{pct(costs.food, costs.netSales)}</b></span>
        <span><small>Labour</small><b>{pct(costs.labour, costs.netSales)}</b></span>
        <span><small>Rent</small><b>{pct(costs.rent, costs.netSales)}</b></span>
      </Link>
      {costs.estimatedFrom || costs.foodFrom.startsWith('estimate') ? (
        <p className="cap hm-note">Food is an estimate until the stock count{costs.estimatedFrom ? `; labour and rent use ${costs.estimatedFrom}` : ''}.</p>
      ) : null}
    </>
  )
}

async function Actions() {
  const [bills, leave, claims] = await Promise.all([
    supabase.from('agent_actions').select('id', { count: 'exact', head: true }).eq('status', 'proposed').like('agent_key', 'stock%').gt('expires_at', new Date().toISOString()),
    supabase.from('hr_leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('documents').select('id', { count: 'exact', head: true }).in('category', ['claim', 'mc']).eq('status', 'new'),
  ])
  const rows = [
    { href: '/approvals', icon: FileText, n: bills.count ?? 0, one: 'bill to approve', many: 'bills to approve' },
    { href: '/hr?tab=approve', icon: CalendarCheck, n: leave.count ?? 0, one: 'leave request', many: 'leave requests' },
    { href: '/claims', icon: Receipt, n: claims.count ?? 0, one: 'claim or MC to check', many: 'claims and MCs to check' },
  ]
  return (
    <>
      {rows.map(a => (
        <Link key={a.href} href={a.href} className={`hm-row${a.n ? '' : ' quiet'}`}>
          <span className="hm-ico"><PendingIcon><a.icon size={19} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
          <span className="hm-text">{a.n ? `${a.n} ${a.n === 1 ? a.one : a.many}` : `No ${a.many}`}</span>
          <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
        </Link>
      ))}
    </>
  )
}

async function Shift({ today }: { today: string }) {
  const [board, ot] = await Promise.all([
    todayBoard(today).catch(() => null),
    supabase.from('ot_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ])
  const list = board?.rows ?? []
  const n = (s: string) => list.filter(r => r.status === s).length
  const text = `${n('in') + n('break')} on shift${n('missing') ? ` · ${n('missing')} late` : ''}${n('not_yet') ? ` · ${n('not_yet')} not in yet` : ''}${ot.count ? ` · ${ot.count} OT to approve` : ''}`
  return (
    <Link href="/overview?tab=attendance" className="hm-row">
      <span className="hm-ico"><PendingIcon><Users size={19} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
      <span className="hm-text">{text}</span>
      <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
    </Link>
  )
}
