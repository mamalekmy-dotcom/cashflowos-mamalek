import Link from 'next/link'
import { PencilLine, Settings } from 'lucide-react'
import { MGMT_SHEET_URL } from '@/lib/mgmt'
import { pnlFor, type Pnl } from '@/lib/pnl'
import { rm, todayISO } from '@/lib/records'
import { getCurrentUser } from '@/lib/auth'
import SheetButton from './SheetButton'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)
}
const monthLabel = (month: string, short = false) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: short ? 'short' : 'long', year: 'numeric', timeZone: 'UTC' })

type Row = { label: string; level: 0 | 1 | 2; now: number | null; before: number | null; note?: string; strong?: boolean; plain?: boolean }

// The Management Report, laid out like TMS: Sales → COGS → Gross profit → expense groups
// → Net profit, this month next to last month, RM and % of sales (incl. service charge).
export default async function ManagementReport({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month: asked } = await searchParams
  const user = await getCurrentUser()
  const today = todayISO()
  const thisMonth = today.slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(asked ?? '') && (asked as string) <= thisMonth ? (asked as string) : thisMonth
  const last = shiftMonth(month, -1)
  const [a, b] = await Promise.all([pnlFor(month, today), pnlFor(last, today)])

  const rows: Row[] = []
  const add = (label: string, level: Row['level'], f: (p: Pnl) => number | null, extra: Partial<Row> = {}) => rows.push({ label, level, now: f(a), before: f(b), ...extra })
  add('Sales (incl. service charge)', 0, p => p.sales.totalSales, { strong: true })
  add('Gross sales', 1, p => p.sales.gross)
  add('Discount', 2, p => -p.sales.discount)
  add('Void', 2, p => -p.sales.voids)
  add('Refund', 2, p => (p.sales.refund ? -p.sales.refund : 0))
  add('Net sales', 1, p => p.sales.netSales)
  add('Dine in', 2, p => p.sales.dineIn)
  add('Dine out (takeaway)', 2, p => p.sales.dineOut)
  add('Delivery (GrabFood)', 2, p => p.sales.delivery)
  add('Service charge 10%', 1, p => p.sales.serviceCharge)
  add('SST 6% (collected for government, not sales)', 1, p => p.sales.sst, { plain: true })
  add('COGS (food cost)', 0, p => p.cogs.cogs, { strong: true, note: a.cogs.note || undefined })
  add('Opening stock', 1, p => p.cogs.opening)
  add('Purchase', 1, p => p.cogs.purchase)
  const sections = [...new Set([...a.cogs.bySection, ...b.cogs.bySection].map(s => s.section))]
  for (const s of sections) add(s, 2, p => p.cogs.bySection.find(x => x.section === s)?.amount ?? null)
  add('Closing stock', 1, p => (p.cogs.closing == null ? null : -p.cogs.closing))
  add('Gross profit', 0, p => p.grossProfit, { strong: true })
  for (const g of a.groups) {
    const bg = (p: Pnl) => p.groups.find(x => x.key === g.key)
    const names = [...new Set([...g.lines, ...(bg(b)?.lines ?? [])].map(l => l.name))]
    if (!names.length) continue
    add(g.label, 0, p => bg(p)?.total ?? 0, { strong: true })
    for (const n of names) {
      const la = g.lines.find(l => l.name === n)
      const note = la?.copiedFrom ? `copied from ${la.copiedFrom}` : la?.estimate ?? (la && la.keyed != null && la.billed ? `keyed ${rm(la.keyed)} + bills ${rm(la.billed)}` : la?.billed && la.keyed == null ? 'from bills' : undefined)
      add(n, 1, p => bg(p)?.lines.find(l => l.name === n)?.amount ?? null, { note })
    }
  }
  add('Total expenses', 0, p => p.expenses, { strong: true })
  add('Net profit before tax', 0, p => p.netProfit, { strong: true })

  const pct = (v: number | null, p: Pnl) => (v == null || !p.sales.totalSales ? '' : `${((v / p.sales.totalSales) * 100).toFixed(1)}%`)
  const money = (v: number | null) => (v == null ? '–' : v < 0 ? `(${rm(-v)})` : rm(v))
  const owner = user?.role === 'owner'

  return (
    <div className="pnl-page">
      <h1 className="ph">Management Report</h1>
      <div className="btnrow" style={{ flexWrap: 'wrap', margin: '6px 0 12px' }}>
        <Link href={`/mgmt/input?month=${month}`} className="btn"><PencilLine size={16} strokeWidth={1.8} aria-hidden="true" style={{ verticalAlign: -3 }} /> Key in {monthLabel(month, true)}</Link>
        {owner ? <Link href="/mgmt/settings" className="btn ghost"><Settings size={16} strokeWidth={1.8} aria-hidden="true" style={{ verticalAlign: -3 }} /> Edit lines</Link> : null}
      </div>
      <SheetButton url={MGMT_SHEET_URL} />

      <div className="pulse-head">
        <Link className="btn ghost" href={`/mgmt?month=${shiftMonth(month, -1)}`} aria-label="Previous month">‹</Link>
        <strong>{monthLabel(month)}{a.running ? ` (${a.daysSoFar} days so far)` : ''}</strong>
        {month < thisMonth ? <Link className="btn ghost" href={`/mgmt?month=${shiftMonth(month, 1)}`} aria-label="Next month">›</Link> : <span />}
      </div>

      <div className="pnl-kpis">
        <div><small>Sales</small><b>{rm(a.sales.totalSales)}</b></div>
        <div><small>Gross profit</small><b>{pct(a.grossProfit, a)}</b></div>
        <div className={a.netProfit >= 0 ? 'ok' : 'bad'}><small>{a.netProfit >= 0 ? 'Net profit' : 'Net loss'}</small><b>{money(a.netProfit)}</b></div>
        <div className={a.flr != null && a.flr > 70 ? 'bad' : ''}><small>FLR</small><b>{a.flr != null ? `${a.flr.toFixed(1)}%` : '–'}</b></div>
      </div>

      <div className="pnl-wrap">
        <table className="pnl">
          <thead>
            <tr><th>Line</th><th>{monthLabel(month, true)}</th><th>%</th><th>{monthLabel(last, true)}</th><th>%</th></tr>
          </thead>
          <tbody>
            {rows.filter(r => r.level < 2 || r.now || r.before || r.strong).map((r, i) => (
              <tr key={i} className={`l${r.level}${r.strong ? ' strong' : ''}`}>
                <td>{r.label}{r.note ? <span className="pnl-note">{r.note}</span> : null}</td>
                <td>{money(r.now)}</td>
                <td>{r.plain ? '' : pct(r.now == null ? null : Math.abs(r.now), a)}</td>
                <td>{money(r.before)}</td>
                <td>{r.plain ? '' : pct(r.before == null ? null : Math.abs(r.before), b)}</td>
              </tr>
            ))}
            <tr className="l0 strong"><td>FLR % <span className="pnl-note">(COGS + salaries + premise rent) ÷ sales</span></td><td colSpan={2}>{a.flr != null ? `${a.flr.toFixed(1)}%` : '–'}</td><td colSpan={2}>{b.flr != null ? `${b.flr.toFixed(1)}%` : '–'}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="cap">% is of sales including service charge. Pax {a.sales.pax.toLocaleString()}{a.sales.perPax ? ` · RM ${a.sales.perPax.toFixed(2)} a head` : ''}. Gas and ice count in COGS.</p>

      {a.bills.length ? (
        <>
          <p className="rowlabel" style={{ marginTop: 18 }}>Bills filed this month</p>
          <table className="tbl" style={{ maxWidth: 720 }}>
            <thead><tr><th>Date</th><th>Bill</th><th>Line</th><th>RM</th></tr></thead>
            <tbody>
              {[...a.bills].sort((x, y) => x.day.localeCompare(y.day)).map(bl => (
                <tr key={bl.id}><td data-label="Date">{bl.day.split('-').reverse().join('/')}</td><td data-label="Bill">{bl.title}</td><td data-label="Line">{bl.expense || '–'}</td><td data-label="RM">{rm(bl.amount)}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  )
}
