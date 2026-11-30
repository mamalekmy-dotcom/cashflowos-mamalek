import PendingIcon from '../_components/PendingIcon'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { costsUpTo } from '@/lib/dashboard'
import { salesByDay } from '@/lib/home'
import { rm, todayISO } from '@/lib/records'
import { supabaseConfigured } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { showsTab } from '@/lib/access'
import { TabIcon } from '../_components/icons'

export const dynamic = 'force-dynamic'

// Reports: one place for every report. A sales card for the month, then one row each.
export default async function Reports() {
  const user = await getCurrentUser()
  const today = todayISO()
  const ym = today.slice(0, 7)
  if (!supabaseConfigured) return <p className="cap">Database not connected.</p>
  const [costs, days] = await Promise.all([costsUpTo(today, today), salesByDay(ym, today, null)])
  const pct = (n: number) => (costs.netSales > 0 ? `${((n / costs.netSales) * 100).toFixed(0)}%` : '–')
  const month = new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })
  const max = Math.max(1, ...days.map(d => d.nett))
  const spark = days.map((d, i) => `${days.length > 1 ? ((i / (days.length - 1)) * 100).toFixed(1) : 0},${(28 - (d.nett / max) * 24).toFixed(1)}`).join(' ')
  const access = user ? { role: user.role, extra_tabs: user.extra_tabs } : null

  const rows = [
    { href: '/overview', title: 'Business overview', sub: 'Sales, costs, daily ops, attendance and leave' },
    { href: '/report', title: 'Daily report', sub: 'Sales, cash and notes by day' },
    { href: '/flr', title: 'FLR', sub: `Food ${pct(costs.food)} · Labour ${pct(costs.labour)} · Rent ${pct(costs.rent)}` },
    { href: '/cogs', title: 'COGS', sub: 'Opening + bought − closing, by month' },
    { href: '/mgmt', title: 'Management report', sub: 'Profit and loss by month' },
    { href: '/subscriptions', title: 'Subscriptions', sub: 'Renewals and monthly costs' },
  ].filter(r => !access || showsTab(access, r.href))

  return (
    <div className="hm">
      <h1 className="ph">Reports</h1>
      <div className="hm-card">
        <div>
          <p className="cap" style={{ margin: 0 }}>Sales · {month} so far</p>
          <p className="hm-mid">{rm(costs.netSales)}</p>
          <p className="cap" style={{ margin: 0 }}>{costs.dayNo} of {costs.days} days</p>
        </div>
        {days.length > 1 ? (
          <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="hm-spark" aria-hidden="true">
            <polyline points={spark} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : null}
      </div>
      {rows.map(r => (
        <Link key={r.href} href={r.href} className="hm-row">
          <span className="hm-ico"><PendingIcon><TabIcon href={r.href} size={19} /></PendingIcon></span>
          <span className="hm-text">{r.title}<small>{r.sub}</small></span>
          <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
        </Link>
      ))}
    </div>
  )
}
