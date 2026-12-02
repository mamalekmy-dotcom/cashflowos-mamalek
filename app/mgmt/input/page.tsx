import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { accessLevel } from '@/lib/access'
import { pnlFor, GROUPS, activeLines } from '@/lib/pnl'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import MonthForm, { type FormGroup, type SalesField } from './MonthForm'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const shiftMonth = (month: string, n: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// The monthly form, like TMS Input → Operating Data. Each line shows what bills already
// filed to it and what last month had; only what you type is saved.
export default async function MonthInput({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await getCurrentUser()
  if (!user || accessLevel(user, '/mgmt') !== 'edit') redirect('/mgmt')
  const { month: asked } = await searchParams
  const today = todayISO()
  const thisMonth = today.slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(asked ?? '') && (asked as string) <= thisMonth ? (asked as string) : thisMonth
  const [p, lines, { data: keyed }, { data: costs }, { data: pm }] = await Promise.all([
    pnlFor(month, today),
    activeLines(),
    supabase.from('monthly_expenses').select('category_id, amount').eq('month', month),
    supabase.from('monthly_costs').select('labour, rent').eq('month', month).maybeSingle(),
    supabase.from('pnl_month').select('*').eq('month', month).maybeSingle(),
  ])
  const k = new Map((keyed ?? []).map(r => [Number(r.category_id), String(r.amount)]))
  const groups: FormGroup[] = GROUPS.map(([key, label]) => ({
    key, label,
    lines: lines.filter(l => l.active && (l.grp || 'operating') === key).map(l => {
      const shown = p.groups.find(g => g.key === key)?.lines.find(x => x.id === l.id)
      const value = l.link === 'labour' ? (costs ? String(costs.labour) : '') : l.link === 'rent' ? (costs ? String(costs.rent) : '') : (k.get(l.id) ?? '')
      return {
        id: l.id, name: l.name, link: l.link, value,
        hint: [shown?.billed ? `bills RM ${shown.billed.toFixed(2)}` : '', shown?.copiedFrom ? `blank copies ${shown.copiedFrom}: RM ${shown.amount.toFixed(2)}` : '', shown?.estimate && !value ? shown.estimate : ''].filter(Boolean).join(' · '),
      }
    }),
  }))
  const auto = (v: number | null) => (v == null ? '' : v.toFixed(2))
  const val = (key: string) => (pm?.[key] == null ? '' : String(pm[key]))
  const sales: SalesField[] = [
    { key: 'gross_sales', label: 'Gross sales', auto: auto(p.sales.gross), value: val('gross_sales') },
    { key: 'discount', label: 'Discount', auto: auto(p.sales.discount), value: val('discount') },
    { key: 'voids', label: 'Void', auto: auto(p.sales.voids), value: val('voids') },
    { key: 'refund', label: 'Refund', auto: '', value: val('refund') },
    { key: 'dine_in', label: 'Dine in', auto: auto(p.sales.dineIn), value: val('dine_in') },
    { key: 'dine_out', label: 'Dine out (takeaway)', auto: auto(p.sales.dineOut), value: val('dine_out') },
    { key: 'delivery', label: 'Delivery (GrabFood)', auto: '', value: val('delivery') },
    { key: 'service_charge', label: 'Service charge 10%', auto: auto(p.sales.serviceCharge), value: val('service_charge') },
    { key: 'sst', label: 'SST 6%', auto: auto(p.sales.sst), value: val('sst') },
    { key: 'pax', label: 'Customer pax', auto: String(p.sales.pax || ''), value: val('pax') },
    { key: 'opening_stock', label: 'Opening stock', auto: auto(p.cogs.opening), value: val('opening_stock') },
    { key: 'purchase', label: 'Purchase', auto: auto(p.cogs.purchase), value: val('purchase') },
    { key: 'closing_stock', label: 'Closing stock', auto: auto(p.cogs.closing), value: val('closing_stock') },
  ]

  return (
    <div className="pnl-page">
      <p className="cap" style={{ margin: 0 }}><Link href={`/mgmt?month=${month}`}>Back to the report</Link></p>
      <h1 className="ph">Key in: {monthLabel(month)}</h1>
      <div className="pulse-head">
        <Link className="btn ghost" href={`/mgmt/input?month=${shiftMonth(month, -1)}`} aria-label="Previous month">‹</Link>
        <strong>{monthLabel(month)}</strong>
        {month < thisMonth ? <Link className="btn ghost" href={`/mgmt/input?month=${shiftMonth(month, 1)}`} aria-label="Next month">›</Link> : <span />}
      </div>
      <p className="cap">Grey numbers come in by themselves (POS, stock sheet, bills). Type only to add or correct; leave blank to keep the automatic figure. Fixed costs left blank copy last month.</p>
      <MonthForm key={month} month={month} groups={groups} sales={sales} />
    </div>
  )
}
