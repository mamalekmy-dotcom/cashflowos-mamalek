import 'server-only'
import { supabase } from './supabase'
import { flrFor, daysIn } from './flr'
import { inCogs } from './cogs-rule'
import { billedExpenses, categories } from './expenses'

// The Management Report: a month's profit and loss. Months the TMS report covers use its
// figures. Later months are built here: nett sales from the POS, COGS from Stock 2026
// (or approved ingredient bills before the count), salaries and rental from the FLR
// key-in, and every other expense from bills sent to the bot plus the monthly key-in.

export type Line = { key: string; label: string; amount: number; keyed?: number; billed?: number; categoryId?: number }
export type Bill = { id: number; day: string; title: string; amount: number; expense: string }

export async function mgmtFor(month: string, today: string) {
  const from = `${month}-01`
  const to = `${month}-${String(daysIn(month)).padStart(2, '0')}`
  const { data: tms } = await supabase.from('monthly_pnl')
    .select('net_sales, cogs, variable_costs, labor, rent, fixed_costs, profit_before_tax').eq('month', month).maybeSingle()

  if (tms) {
    const n = (v: unknown) => Number(v) || 0
    const lines: Line[] = [
      { key: 'salaries', label: 'Salaries', amount: n(tms.labor) },
      { key: 'rental', label: 'Rental', amount: n(tms.rent) },
      { key: 'other-variable', label: 'Other variable costs', amount: n(tms.variable_costs) - n(tms.cogs) },
      { key: 'other-fixed', label: 'Other fixed costs', amount: n(tms.fixed_costs) - n(tms.labor) - n(tms.rent) },
    ]
    const netSales = n(tms.net_sales)
    const cogs = n(tms.cogs)
    return {
      source: 'tms' as const, running: false, daysSoFar: daysIn(month), netSales, cogs,
      cogsFrom: 'from the TMS report', lines, bills: [] as Bill[],
      expenses: lines.reduce((s, l) => s + l.amount, 0),
      profit: n(tms.profit_before_tax), keyed: new Map<number, number>(),
    }
  }

  const [f, cats, bills, { data: keyedRows }, { data: stock }] = await Promise.all([
    flrFor(month, today),
    categories(),
    billedExpenses(from, to),
    supabase.from('monthly_expenses').select('category_id, amount').eq('month', month),
    supabase.from('stock_counts').select('section, item, bought_amount').eq('month', month),
  ])
  const share = f.daysSoFar / daysIn(month)
  const keyed = new Map((keyedRows ?? []).map(r => [Number(r.category_id), Number(r.amount) || 0]))

  // A bill's category, matched by name. Older bills carry the reader's own guess, which
  // counts only when it is one of the report's categories.
  const byName = new Map(cats.map(c => [c.name.toLowerCase(), c]))
  const billed = new Map<number, number>()
  let loose = 0
  for (const b of bills) {
    const c = byName.get(b.expense.toLowerCase())
    if (c) billed.set(c.id, (billed.get(c.id) ?? 0) + b.amount)
    else loose += b.amount
  }

  const lines: Line[] = [
    { key: 'salaries', label: f.estimatedFrom ? `Salaries (estimate from ${f.estimatedFrom})` : 'Salaries', amount: f.labour },
    { key: 'rental', label: f.estimatedFrom ? `Rental (estimate from ${f.estimatedFrom})` : 'Rental', amount: f.rent },
    ...cats.map(c => {
      const k = (keyed.get(c.id) ?? 0) * share
      const b = billed.get(c.id) ?? 0
      return { key: `c${c.id}`, label: c.name, amount: k + b, keyed: k, billed: b, categoryId: c.id }
    }),
    {
      key: 'supplies', label: 'Kitchen supplies (Stock 2026 OTHERS)',
      amount: (stock ?? []).filter(r => !inCogs(r.section, r.item)).reduce((s, r) => s + Number(r.bought_amount), 0),
    },
    { key: 'loose', label: 'Bills without a category', amount: loose },
  ]
  const expenses = lines.reduce((s, l) => s + l.amount, 0)
  return {
    source: 'app' as const, running: f.running, daysSoFar: f.daysSoFar, netSales: f.netSales, cogs: f.food,
    cogsFrom: f.foodFrom, lines, bills: bills as Bill[], expenses,
    profit: f.netSales - f.food - expenses, keyed,
    fullLabour: f.fullLabour, fullRent: f.fullRent, costsFrom: f.costsFrom,
  }
}

export const MGMT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1BDY-rFBAPFcwB25nZhxqe88al0nKQ44mpS2AH0KJPfo/edit'
const FIRST_MONTH = '2026-01'

// Every month of the year so far, written to the Google Sheet. Run each morning.
export async function pushMgmtSheet(today: string) {
  const { writeMgmtSheet } = await import('./stock-sheet')
  const { pnlFor } = await import('./pnl')
  const months: string[] = []
  for (let m = FIRST_MONTH; m <= today.slice(0, 7);) {
    months.push(m)
    const [y, mm] = m.split('-').map(Number)
    m = new Date(Date.UTC(y, mm, 1)).toISOString().slice(0, 7)
  }
  const r2 = (n: number) => Math.round(n * 100) / 100
  const pct = (n: number | null, of: number) => (n != null && of ? `${((Math.abs(n) / of) * 100).toFixed(1)}%` : '')
  // Same layout as the app's Management Report (lib/pnl.ts), one tab a month.
  const summary: (string | number)[][] = [['Month', 'Sales (incl. service charge)', 'COGS', 'Gross profit', 'Expenses', 'Net profit', 'Profit %', 'FLR %']]
  const tabs: { month: string; rows: (string | number)[][] }[] = []
  for (const month of months) {
    const p = await pnlFor(month, today)
    const base = p.sales.totalSales
    summary.push([month, r2(base), r2(p.cogs.cogs), r2(p.grossProfit), r2(p.expenses), r2(p.netProfit), pct(p.netProfit, base), p.flr != null ? `${p.flr.toFixed(1)}%` : ''])
    const row = (label: string, v: number | null, plain = false): (string | number)[] => [label, v == null ? '' : r2(v), plain ? '' : pct(v, base)]
    const rows: (string | number)[][] = [
      ['Line', 'RM', '% of sales'],
      row('SALES (incl. service charge)', base),
      row('   Gross sales', p.sales.gross), row('      Discount', -p.sales.discount), row('      Void', -p.sales.voids), row('      Refund', -p.sales.refund),
      row('   Net sales', p.sales.netSales), row('      Dine in', p.sales.dineIn), row('      Dine out (takeaway)', p.sales.dineOut), row('      Delivery (GrabFood)', p.sales.delivery),
      row('   Service charge 10%', p.sales.serviceCharge), row('   SST 6% (not sales)', p.sales.sst, true),
      row('COGS (food cost)', p.cogs.cogs), row('   Opening stock', p.cogs.opening), row('   Purchase', p.cogs.purchase),
      ...p.cogs.bySection.map(s => row(`      ${s.section}`, s.amount)),
      row('   Closing stock', p.cogs.closing == null ? null : -p.cogs.closing),
      row('GROSS PROFIT', p.grossProfit),
    ]
    for (const g of p.groups) {
      if (!g.lines.length) continue
      rows.push(row(g.label.toUpperCase(), g.total))
      for (const l of g.lines) if (l.amount) rows.push(row(`   ${l.name}${l.copiedFrom ? ` (copied from ${l.copiedFrom})` : ''}`, l.amount))
    }
    rows.push(row('TOTAL EXPENSES', p.expenses), row('NET PROFIT BEFORE TAX', p.netProfit), ['FLR % (COGS + salaries + premise rent)', p.flr != null ? `${p.flr.toFixed(1)}%` : '', ''])
    if (p.bills.length) rows.push(['', '', ''], ['Bills', 'RM', 'Line'], ...[...p.bills].sort((a, b) => a.day.localeCompare(b.day)).map(b => [`${b.day} ${b.title}`, r2(b.amount), b.expense || '']))
    tabs.push({ month, rows })
  }
  return writeMgmtSheet({ summary, months: tabs })
}
