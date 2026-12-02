import 'server-only'
import { supabase } from './supabase'
import { daysIn, flrFor } from './flr'
import { inCogs } from './cogs-rule'
import { billedExpenses } from './expenses'

// Management Report v2 (Eric, 2 Dec 2026), laid out like TMS / the consultant's sheet:
// Sales (by channel, service charge, SST) → COGS (opening + purchase by section − closing)
// → Gross profit → Labour · Rental · Utilities · Marketing · Operating · Professional ·
// Other → Net profit before tax, and FLR % = (COGS + salaries + premise rent) ÷ sales.
// Lines are expense_categories (owners add / rename / move them in Settings). A line's
// month = keyed in (monthly form) + bills filed to it; fixed lines copy last month's
// keyed amount until changed. Salaries and premise rent live in monthly_costs (FLR).

export const GROUPS = [
  ['labour', 'Labour'], ['rental', 'Rental'], ['utilities', 'Utilities'], ['marketing', 'Marketing'],
  ['operating', 'Operating expenses'], ['professional', 'Professional fees'], ['other', 'Other expenses'],
] as const
export type GroupKey = (typeof GROUPS)[number][0]
export const groupName = (k: string) => GROUPS.find(g => g[0] === k)?.[1] ?? 'Other expenses'

export type PnlLine = {
  id: number | null; name: string; amount: number
  keyed: number | null; billed: number; copiedFrom: string | null; estimate: string | null
  link: string | null; carry: boolean
}
export type PnlGroup = { key: string; label: string; lines: PnlLine[]; total: number }
export type Pnl = Awaited<ReturnType<typeof pnlFor>>

const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))
const prevMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })

export async function activeLines() {
  const { data } = await supabase.from('expense_categories').select('id, name, sort, grp, active, carry, link').order('sort').order('name')
  return (data ?? []) as { id: number; name: string; sort: number; grp: string; active: boolean; carry: boolean; link: string | null }[]
}

export async function pnlFor(month: string, today: string) {
  const from = `${month}-01`
  const to = `${month}-${String(daysIn(month)).padStart(2, '0')}`
  const back = [prevMonth(month), prevMonth(prevMonth(month)), prevMonth(prevMonth(prevMonth(month)))]
  const [lines, { data: pm }, { data: tms }, { data: sales }, { data: stock }, { data: closed }, { data: keyedRows }, { data: earlier }, bills, f] = await Promise.all([
    activeLines(),
    supabase.from('pnl_month').select('*').eq('month', month).maybeSingle(),
    supabase.from('monthly_pnl').select('*').eq('month', month).maybeSingle(),
    supabase.from('daily_sales').select('net_sales, discount, voids, service_charge, sst, pax, dine_in, to_go, delivery').gte('sale_date', from).lte('sale_date', to),
    supabase.from('stock_counts').select('section, item, opening_amount, bought_amount, closing_amount').eq('month', month),
    supabase.from('stock_closed').select('month').eq('month', month).maybeSingle(),
    supabase.from('monthly_expenses').select('category_id, amount').eq('month', month),
    supabase.from('monthly_expenses').select('month, category_id, amount').in('month', back),
    billedExpenses(from, to),
    flrFor(month, today),
  ])

  // ---- Sales: keyed month (TMS copy) first, else the POS days.
  const sum = (k: string) => (sales ?? []).reduce((s, r: any) => s + (Number(r[k]) || 0), 0)
  const posDays = (sales ?? []).length
  const pick = (key: string, pos: number) => num(pm?.[key]) ?? pos
  const gross = num(pm?.gross_sales) ?? (posDays ? sum('net_sales') : Number(tms?.gross_sales ?? tms?.net_sales ?? 0))
  const discount = pick('discount', sum('discount'))
  const voids = pick('voids', sum('voids'))
  const refund = num(pm?.refund) ?? 0
  const netSales = r2(gross - discount - voids - refund)
  const serviceCharge = pick('service_charge', sum('service_charge'))
  const sst = pick('sst', sum('sst'))
  const delivery = num(pm?.delivery) ?? sum('delivery')
  const dineOutPos = sum('to_go')
  const dineOut = num(pm?.dine_out) ?? dineOutPos
  const dineIn = num(pm?.dine_in) ?? (dineOutPos || sum('dine_in') ? sum('dine_in') : Math.max(0, netSales - dineOut - delivery))
  const pax = num(pm?.pax) ?? sum('pax')
  const totalSales = r2(netSales + serviceCharge) // Eric: service charge counts as sales

  // ---- COGS: opening + purchase − closing. Purchase split by stock section.
  // The sheet import runs once a morning (and skips a month that doesn't add up), so bills
  // recorded in the app count straight away: an item's bought = the larger of the two.
  const [{ data: appBills }, { data: itemList }] = await Promise.all([
    supabase.from('stock_daily').select('item, amount').gte('stock_date', from).lte('stock_date', to),
    supabase.from('stock_items').select('name, section'),
  ])
  const k = (n: string) => String(n).trim().replace(/\s+/g, ' ').toUpperCase()
  const liveBought = new Map<string, number>()
  for (const r of (appBills ?? []) as any[]) liveBought.set(k(r.item), (liveBought.get(k(r.item)) ?? 0) + (Number(r.amount) || 0))
  const stockRows: any[] = ((stock ?? []) as any[]).map(r => ({ ...r, bought_amount: Math.max(Number(r.bought_amount) || 0, liveBought.get(k(r.item)) ?? 0) }))
  for (const [key, amount] of liveBought) {
    if (stockRows.some(r => k(r.item) === key)) continue
    const it = ((itemList ?? []) as any[]).find(i => k(i.name) === key)
    stockRows.push({ section: it?.section ?? 'Other', item: it?.name ?? key, opening_amount: 0, bought_amount: amount, closing_amount: 0 })
  }
  const cogsRows = stockRows.filter((r: any) => inCogs(r.section, r.item))
  const bySectionMap = new Map<string, number>()
  for (const r of cogsRows as any[]) bySectionMap.set(r.section || 'Other', (bySectionMap.get(r.section || 'Other') ?? 0) + (Number(r.bought_amount) || 0))
  const bySection = [...bySectionMap].map(([section, amount]) => ({ section, amount: r2(amount) })).filter(s => s.amount).sort((a, b) => b.amount - a.amount)
  const stockSum = (k: string) => cogsRows.reduce((s, r: any) => s + (Number(r[k]) || 0), 0)
  let opening = num(pm?.opening_stock) ?? (cogsRows.length ? stockSum('opening_amount') : num(tms?.opening_stock))
  let purchase = num(pm?.purchase) ?? (cogsRows.length ? stockSum('bought_amount') : num(tms?.purchases))
  let closing = num(pm?.closing_stock) ?? (closed ? stockSum('closing_amount') : num(tms?.closing_stock))
  let cogs: number
  let cogsNote = ''
  if (num(pm?.purchase) != null || closed || (tms && !cogsRows.length)) {
    cogs = r2((opening ?? 0) + (purchase ?? 0) - (closing ?? 0))
    if (tms && num(pm?.purchase) == null && !closed && !cogsRows.length) cogs = Number(tms.cogs) || cogs
  } else {
    cogs = r2(f.food)
    cogsNote = `Estimate until the stock count is done (${f.foodFrom}).`
    closing = null
  }
  opening = opening != null ? r2(opening) : null
  purchase = purchase != null ? r2(purchase) : null

  // ---- Expense lines.
  const keyed = new Map((keyedRows ?? []).map(r => [Number(r.category_id), Number(r.amount) || 0]))
  const byName = new Map(lines.map(c => [c.name.toLowerCase(), c]))
  const billed = new Map<number, number>()
  const loose: typeof bills = []
  for (const b of bills) {
    const c = byName.get(b.expense.toLowerCase())
    if (c) billed.set(c.id, (billed.get(c.id) ?? 0) + b.amount)
    else loose.push(b)
  }
  const copied = (id: number): { amount: number; from: string } | null => {
    for (const m of back) {
      const row = (earlier ?? []).find(e => e.month === m && Number(e.category_id) === id)
      if (row && Number(row.amount)) return { amount: Number(row.amount), from: m }
    }
    return null
  }
  const groups: PnlGroup[] = GROUPS.map(([key, label]) => {
    const out: PnlLine[] = lines.filter(c => (c.grp || 'operating') === key && (c.active || keyed.has(c.id) || billed.has(c.id))).map(c => {
      const k = keyed.has(c.id) ? keyed.get(c.id)! : null
      const b = r2(billed.get(c.id) ?? 0)
      if (c.link === 'labour' || c.link === 'rent') {
        const amount = r2(c.link === 'labour' ? f.labour : f.rent)
        const isKeyed = c.link === 'labour' ? f.keyedLabour != null : f.keyedRent != null
        return { id: c.id, name: c.name, amount, keyed: isKeyed ? amount : null, billed: 0, copiedFrom: null, estimate: f.estimatedFrom ? `estimate from ${f.estimatedFrom}` : null, link: c.link, carry: c.carry }
      }
      // Months copied from TMS are complete as they are: blank there means nothing was spent.
      const carry = c.carry && k == null && !b && pm?.source !== 'tms' ? copied(c.id) : null
      return { id: c.id, name: c.name, amount: r2((k ?? 0) + b + (carry?.amount ?? 0)), keyed: k, billed: b, copiedFrom: carry ? monthLabel(carry.from) : null, estimate: null, link: c.link, carry: c.carry }
    })
    if (key === 'operating') {
      const supplies = stockRows.filter((r: any) => !inCogs(r.section, r.item)).reduce((s, r: any) => s + (Number(r.bought_amount) || 0), 0)
      if (supplies) out.push({ id: null, name: 'Kitchen supplies (stock sheet OTHERS)', amount: r2(supplies), keyed: null, billed: 0, copiedFrom: null, estimate: null, link: null, carry: false })
    }
    if (key === 'other') {
      const l = loose.reduce((s, b) => s + b.amount, 0)
      if (l) out.push({ id: null, name: 'Bills without a line', amount: r2(l), keyed: null, billed: r2(l), copiedFrom: null, estimate: null, link: null, carry: false })
    }
    return { key, label, lines: out, total: r2(out.reduce((s, l) => s + l.amount, 0)) }
  })

  const expenses = r2(groups.reduce((s, g) => s + g.total, 0))
  const grossProfit = r2(totalSales - cogs)
  const netProfit = r2(grossProfit - expenses)
  const salaries = groups.flatMap(g => g.lines).find(l => l.link === 'labour')?.amount ?? 0
  const premise = groups.flatMap(g => g.lines).find(l => l.link === 'rent')?.amount ?? 0
  const flr = totalSales ? ((cogs + salaries + premise) / totalSales) * 100 : null

  return {
    month, running: f.running, daysSoFar: f.daysSoFar,
    sales: { gross: r2(gross), discount: r2(discount), voids: r2(voids), refund: r2(refund), netSales, serviceCharge: r2(serviceCharge), sst: r2(sst), totalSales, dineIn: r2(dineIn), dineOut: r2(dineOut), delivery: r2(delivery), pax, perPax: pax ? r2(totalSales / pax) : null, keyed: Boolean(pm?.gross_sales != null), posDays },
    cogs: { opening, purchase, closing, cogs, bySection, note: cogsNote, counted: Boolean(closed) },
    groups, expenses, grossProfit, netProfit, flr, flrParts: { cogs, salaries, premise },
    bills,
  }
}
