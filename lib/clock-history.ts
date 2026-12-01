import 'server-only'
import { reportFor, type Punch } from './attendance'
import { supabase } from './supabase'

// Clock history for a date range (Malaysia days): every punch, and per person their
// days present, hours, approved OT and anything to check. Shared by the page and the
// Excel download.

export const MAX_DAYS = 93
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const isDate = (d?: string) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')

export type HistoryRow = { id: number; user_id: number; kind: string; punched_at: string; lat: number | null; lng: number | null; distance_m: number | null; photo_path: string | null; shop_photo_path: string | null }
export type PersonTotal = { id: number; name: string; staffNo: string; days: number; minutes: number; ot: number; checks: string[] }

// The range asked for, made safe: from ≤ to, at most MAX_DAYS, today by default.
export function rangeOf(from: string | undefined, to: string | undefined, today: string) {
  let a = isDate(from) ? from! : isDate(to) ? to! : today
  let b = isDate(to) ? to! : a
  if (a > b) [a, b] = [b, a]
  if (Date.parse(b) - Date.parse(a) > (MAX_DAYS - 1) * 86_400_000) a = addDays(b, 1 - MAX_DAYS)
  return { from: a, to: b }
}

export async function clockHistory(from: string, to: string, person: number | null) {
  let q = supabase.from('punches').select('id, user_id, kind, punched_at, lat, lng, distance_m, photo_path, shop_photo_path')
    .gte('punched_at', `${from}T00:00:00+08:00`).lt('punched_at', `${addDays(to, 1)}T00:00:00+08:00`)
    .order('punched_at', { ascending: false }).limit(5000)
  if (person) q = q.eq('user_id', person)
  const [{ data: punches }, { data: users }, { data: staff }, { data: pinRow }, { data: roster }, { data: ot }] = await Promise.all([
    q,
    supabase.from('app_users').select('id, name').order('name'),
    supabase.from('hr_people').select('user_id, staff_no'),
    supabase.from('app_settings').select('value').eq('key', 'shop_pin').maybeSingle(),
    supabase.from('roster').select('user_id, work_date').gte('work_date', from).lte('work_date', to),
    supabase.from('ot_requests').select('user_id, hours').eq('status', 'approved').gte('work_date', from).lte('work_date', to),
  ])
  const rows = (punches ?? []) as HistoryRow[]
  const radius = (pinRow?.value as { radius?: number } | undefined)?.radius ?? 100
  const nameOf = (id: number) => users?.find(u => u.id === id)?.name ?? '—'
  const staffNo = (id: number) => String(staff?.find(s => s.user_id === id)?.staff_no ?? '')
  const ids = [...new Set(rows.map(r => r.user_id))]
  const totals: PersonTotal[] = ids.map(id => {
    const rep = reportFor(rows.filter(r => r.user_id === id) as unknown as Punch[], new Set((roster ?? []).filter(r => r.user_id === id).map(r => String(r.work_date))), radius)
    const checks = [rep.noShift && 'Worked a day with no shift', rep.missingOut && 'Missing clock-out', rep.farFromPin && 'Far from shop', rep.noGps && 'No GPS'].filter(Boolean) as string[]
    const otHours = (ot ?? []).filter(o => o.user_id === id).reduce((s, o) => s + Number(o.hours || 0), 0)
    return { id, name: nameOf(id), staffNo: staffNo(id), days: rep.days, minutes: rep.minutes, ot: Math.round(otHours * 100) / 100, checks }
  }).sort((a, b) => a.name.localeCompare(b.name))
  return { rows, users: (users ?? []) as { id: number; name: string }[], nameOf, staffNo, radius, totals }
}
