import 'server-only'
import { supabase } from '@/lib/supabase'
import { datesBetween } from './rules'

// The Leave section's shared reads: the month calendar by department, the clash rule,
// and everyone's balance for the year.
//
// Clash rule (Eric, 30 Nov 2026): any leave counts as away; at most MAX_PER_DEPT person
// per department per day. A second person may still apply and be approved, but it's
// flagged everywhere and the owners get a notice.

export const MAX_PER_DEPT = 1
export const DEPTS = ['FOH', 'BOH'] as const
export const AL = 'AL'

export type Person = { id: number; name: string; dept: string; userId: number | null; joinDate: string | null }
export type Req = { id: number; version: number; personId: number; type: string; start: string; end: string; days: number; status: string; reason: string | null; createdAt: string }

const deptOf = (d: string | null) => {
  const u = (d ?? '').toUpperCase()
  return u === 'FOH' || u === 'BOH' ? u : 'Other'
}

export async function people(): Promise<Person[]> {
  const { data } = await supabase.from('hr_people').select('id, full_name, preferred_name, department, user_id, join_date, employment_status, is_demo')
    .neq('employment_status', 'left').order('full_name')
  return ((data ?? []) as any[]).filter(p => !p.is_demo)
    .map(p => ({ id: p.id, name: p.preferred_name || p.full_name, dept: deptOf(p.department), userId: p.user_id, joinDate: p.join_date }))
}

// Approved and waiting leave touching [from, to].
export async function requestsBetween(from: string, to: string): Promise<Req[]> {
  const { data } = await supabase.from('hr_leave_requests')
    .select('id, version, person_id, leave_type, start_date, end_date, days, status, reason, created_at')
    .in('status', ['pending', 'approved']).lte('start_date', to).gte('end_date', from).order('start_date')
  return ((data ?? []) as any[]).map(r => ({
    id: r.id, version: r.version, personId: r.person_id, type: r.leave_type, start: r.start_date, end: r.end_date,
    days: Number(r.days), status: r.status, reason: r.reason, createdAt: r.created_at,
  }))
}

export type Clash = { personId: number; name: string; dates: string[]; status: string }

// Others in the same department who are away on any of this request's days.
export function clashesOf(r: Req, all: Req[], ppl: Person[]): Clash[] {
  const me = ppl.find(p => p.id === r.personId)
  if (!me || me.dept === 'Other') return []
  const mine = new Set(datesBetween(r.start, r.end))
  const out = new Map<number, Clash>()
  for (const o of all) {
    if (o.id === r.id || o.personId === r.personId) continue
    const them = ppl.find(p => p.id === o.personId)
    if (!them || them.dept !== me.dept) continue
    const overlap = datesBetween(o.start, o.end).filter(d => mine.has(d))
    if (!overlap.length) continue
    const c = out.get(o.personId) ?? { personId: o.personId, name: them.name, dates: [], status: o.status }
    c.dates.push(...overlap)
    if (o.status === 'approved') c.status = 'approved'
    out.set(o.personId, c)
  }
  return [...out.values()]
}

export type DayEntry = { personId: number; name: string; status: string; type: string; reqId: number }
export type CalDay = { date: string; byDept: Record<string, DayEntry[]>; clash: string[] }

export async function monthCalendar(month: string): Promise<{ days: CalDay[]; people: Person[] }> {
  const [y, m] = month.split('-').map(Number)
  const first = `${month}-01`
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  const [ppl, reqs] = await Promise.all([people(), requestsBetween(first, last)])
  const days: CalDay[] = datesBetween(first, last).map(date => ({ date, byDept: { FOH: [], BOH: [], Other: [] }, clash: [] }))
  const at = new Map(days.map(d => [d.date, d]))
  for (const r of reqs) {
    const p = ppl.find(x => x.id === r.personId)
    if (!p) continue
    for (const d of datesBetween(r.start, r.end)) {
      const day = at.get(d)
      if (day) day.byDept[p.dept].push({ personId: p.id, name: p.name, status: r.status, type: r.type, reqId: r.id })
    }
  }
  for (const d of days) for (const dept of DEPTS) if (d.byDept[dept].length > MAX_PER_DEPT) d.clash.push(dept)
  return { days, people: ppl }
}

export type Balance = { person: Person; entitled: number | null; taken: number; waiting: number; left: number | null; nextOff: string | null }

// Annual leave for the year: entitlement (+ adjustments) minus taken, from the ledger;
// waiting = pending days not yet taken off.
export async function teamBalances(year: number, today: string): Promise<Balance[]> {
  const [ppl, { data: ledger }, reqs] = await Promise.all([
    people(),
    supabase.from('hr_leave_ledger').select('person_id, leave_type, delta, kind').eq('year', year).eq('leave_type', AL),
    requestsBetween(`${year}-01-01`, `${year}-12-31`),
  ])
  return ppl.map(p => {
    const rows = ((ledger ?? []) as any[]).filter(l => l.person_id === p.id)
    const entitled = rows.filter(l => ['entitlement', 'accrual', 'adjustment'].includes(l.kind)).reduce((s, l) => s + Number(l.delta), 0)
    const taken = -rows.filter(l => l.kind === 'taken' || l.kind === 'reversal').reduce((s, l) => s + Number(l.delta), 0)
    const waiting = reqs.filter(r => r.personId === p.id && r.status === 'pending' && r.type === AL).reduce((s, r) => s + r.days, 0)
    const next = reqs.filter(r => r.personId === p.id && r.status === 'approved' && r.end >= today).map(r => r.start).sort()[0] ?? null
    return { person: p, entitled: rows.length ? entitled : null, taken, waiting, left: rows.length ? entitled - taken : null, nextOff: next }
  })
}

// Years-of-service annual leave (Employment Act minimums), from 2027. A joiner in the
// year gets a share by months left in the year.
export function entitlementFor(joinDate: string | null, year: number): number {
  if (!joinDate) return 8
  const join = new Date(`${joinDate}T00:00:00Z`)
  const startOfYear = new Date(Date.UTC(year, 0, 1))
  const years = (startOfYear.getTime() - join.getTime()) / (365.25 * 86_400_000)
  const full = years >= 5 ? 16 : years >= 2 ? 12 : 8
  if (join.getUTCFullYear() === year) return Math.round((full * (12 - join.getUTCMonth())) / 12 * 2) / 2
  return full
}
