import 'server-only'
import { supabase } from './supabase'
import { countList, type SheetCountItem } from './stock-sheet'

// Month-end closing count (/count). Staff count their sheet sections on the phone after
// closing on the last day; the owner checks the flags and approves once, which writes
// the CLOSING column in the stock sheet (and next month's opening), and locks COGS.

// Reminders (9pm team, 11pm owner) start with this month. The page works for any month.
export const FIRST_COUNT = '2026-12' // November 2026 is keyed into the sheet by hand
// The count stays open into the new month until approved, up to this day.
const OPEN_UNTIL_DAY = 7
// Flags: used this much more or less than usual (share of usual), worth at least this much.
const USAGE_OFF = 0.5
const FLAG_MIN_RM = 50

export const ymShift = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
export const lastDayOf = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
export const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// Which month's count is open today: the last day of a month opens it, and it stays open
// into the first week of the next month (until approved).
export function openCountMonth(today: string): string | null {
  const ym = today.slice(0, 7)
  const m = today === lastDayOf(ym) ? ym : Number(today.slice(8)) <= OPEN_UNTIL_DAY ? ymShift(ym, -1) : null
  return m && m >= FIRST_COUNT ? m : null
}

// A practice count: app_settings 'count_demo' = { month: '2026-11', users: [21] } opens
// that month's count for those logins only (no reminders). Delete the row to end it.
export async function countMonthFor(userId: number, today: string): Promise<string | null> {
  const open = openCountMonth(today)
  if (open) return open
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'count_demo').maybeSingle()
  const v = data?.value as { month?: string; users?: number[] } | undefined
  return v?.month && (v.users ?? []).includes(userId) ? v.month : null
}

export type CountRow = SheetCountItem & {
  qty: number | null; by: string | null; at: string | null
  optional: boolean      // nothing at the start of the month and nothing bought: 0 unless someone sees some
  usual: number | null   // usual monthly use, from the last 3 months
  flag: string | null
}
export type CountData = {
  month: string; tab: string; rows: CountRow[]; sections: string[]
  owners: Record<string, { id: number; name: string }[]>
  closed: { at: string; by: string | null } | null
}

const round = (n: number) => Math.round(n * 1000) / 1000
const qtyText = (n: number) => String(Math.abs(n) >= 20 ? Math.round(n) : Math.round(n * 100) / 100)

// Usual use per item (by name): opening + bought − closing, averaged over the last 3
// months that have a count. Closing is the next month's opening when that's in.
async function usualUse(month: string): Promise<Map<string, number>> {
  const from = ymShift(month, -4)
  const { data } = await supabase.from('stock_counts').select('month, item, opening_qty, bought_qty, closing_qty')
    .gte('month', from).lt('month', month).limit(5000)
  const byMonth = new Map<string, Map<string, { open: number; bought: number; close: number }>>()
  for (const r of (data ?? []) as any[]) {
    const m = byMonth.get(r.month) ?? new Map()
    const k = String(r.item).toUpperCase().trim()
    const e = m.get(k) ?? { open: 0, bought: 0, close: 0 }
    e.open += Number(r.opening_qty) || 0; e.bought += Number(r.bought_qty) || 0; e.close += Number(r.closing_qty) || 0
    m.set(k, e)
    byMonth.set(r.month, m)
  }
  const uses = new Map<string, number[]>()
  for (const m of [...byMonth.keys()].sort().slice(-3)) {
    const next = byMonth.get(ymShift(m, 1))
    for (const [k, e] of byMonth.get(m)!) {
      const close = next?.get(k)?.open ?? e.close
      const used = e.open + e.bought - close
      if (used >= 0) uses.set(k, [...(uses.get(k) ?? []), used])
    }
  }
  return new Map([...uses].map(([k, xs]) => [k, xs.reduce((a, b) => a + b, 0) / xs.length]))
}

function flagFor(r: CountRow): string | null {
  if (r.qty == null) return null
  const had = r.open + r.bought
  if (r.qty > had + Math.max(0.5, had * 0.05)) return `More than you had: ${qtyText(had)} (opening ${qtyText(r.open)} + bought ${qtyText(r.bought)})`
  if (r.usual != null && r.usual > 0) {
    const used = had - r.qty
    const off = used - r.usual
    if (Math.abs(off) > r.usual * USAGE_OFF && Math.abs(off) * r.price >= FLAG_MIN_RM) {
      return `Used ${qtyText(used)}, usually about ${qtyText(r.usual)} a month (${off > 0 ? 'much more' : 'much less'})`
    }
  }
  return null
}

export async function loadCount(month: string): Promise<CountData> {
  const [sheet, entries, owners, closed, usual] = await Promise.all([
    countList(month),
    supabase.from('stock_count_entries').select('row_no, qty, counted_at, app_users!stock_count_entries_counted_by_fkey(name)').eq('month', month),
    supabase.from('stock_count_sections').select('section, user_id, app_users!stock_count_sections_user_id_fkey(name)'),
    supabase.from('stock_closed').select('closed_at, app_users!stock_closed_closed_by_fkey(name)').eq('month', month).maybeSingle(),
    usualUse(month),
  ])
  if (entries.error) throw new Error(entries.error.message)
  const byRow = new Map(((entries.data ?? []) as any[]).map(e => [Number(e.row_no), e]))
  const rows: CountRow[] = sheet.items.map(it => {
    const e = byRow.get(it.row)
    const r: CountRow = {
      ...it,
      qty: e ? Number(e.qty) : null, by: e?.app_users?.name ?? null, at: e?.counted_at ?? null,
      optional: !it.open && !it.bought,
      usual: usual.get(it.name.toUpperCase().trim()) ?? null,
      flag: null,
    }
    r.flag = flagFor(r)
    return r
  })
  const sections = [...new Set(rows.map(r => r.section))]
  const map: CountData['owners'] = {}
  for (const o of (owners.data ?? []) as any[]) (map[o.section] ??= []).push({ id: Number(o.user_id), name: o.app_users?.name ?? '?' })
  const c = closed.data as any
  return { month, tab: sheet.tab, rows, sections, owners: map, closed: c ? { at: c.closed_at, by: c.app_users?.name ?? null } : null }
}

// The quantity each item closes at on Approve: what was counted, else what's already in
// the sheet's CLOSING column, else 0 for items that had nothing. Null = still missing.
export const finalQty = (r: CountRow): number | null => r.qty ?? r.close ?? (r.optional ? 0 : null)

export const closingValue = (rows: CountRow[]) => rows.reduce((t, r) => t + (finalQty(r) ?? 0) * r.price, 0)
