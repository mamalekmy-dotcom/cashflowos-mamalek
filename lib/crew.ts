import 'server-only'
import { redirect } from 'next/navigation'
import { getCurrentUser } from './auth'
import { dayOfIso, workedMinutes, type Shift } from './clock'
import { dictFor } from './i18n'
import { supabase } from './supabase'

// Shared reads for the crew screens (Home, Me): who's asking in which language, their
// punches by month, and their roster by week with who else is on the same shift.

export async function crewContext() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  return { user, t: dictFor(user.lang) }
}

export const ymShift = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const t5 = (t: string | null | undefined) => (t ? String(t).slice(0, 5) : '')
export const shiftText = (s: Shift) => `${t5(s.start_time)}–${t5(s.end_time)}${s.start2 ? `, ${t5(s.start2)}–${t5(s.end2)}` : ''}`
// Dates shown in the person's language.
const LOCALE: Record<string, string> = { en: 'en-GB', ms: 'ms-MY', zh: 'zh-CN', my: 'my-MM' }
export const dayLabel = (iso: string, lang?: string | null) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(LOCALE[lang ?? 'en'] ?? 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
export const monthLabel = (ym: string, lang?: string | null) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(LOCALE[lang ?? 'en'] ?? 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

export type DayPunches = { day: string; punches: { kind: string; punched_at: string; flags: string[] }[]; minutes: number }

export async function monthPunches(userId: number, month: string): Promise<{ days: DayPunches[]; minutes: number }> {
  const next = ymShift(month, 1)
  const { data } = await supabase.from('punches').select('kind, punched_at, flags').eq('user_id', userId)
    .gte('punched_at', `${month}-01T00:00:00+08:00`).lt('punched_at', `${next}-01T00:00:00+08:00`).order('punched_at')
  const byDay = new Map<string, DayPunches['punches']>()
  for (const p of (data ?? []) as any[]) byDay.set(dayOfIso(p.punched_at), [...(byDay.get(dayOfIso(p.punched_at)) ?? []), p])
  const days = [...byDay].sort((a, b) => b[0].localeCompare(a[0])).map(([day, punches]) => ({ day, punches, minutes: workedMinutes(punches) }))
  return { days, minutes: days.reduce((s, d) => s + d.minutes, 0) }
}

const mondayOf = (d: string) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10) }

export type RosterDay = { day: string; code: string | null; shift: Shift | null; mates: string[] }

// Every day from `from` for `n` days: their shift (or off) and teammates on the same shift.
export async function weekRoster(userId: number, from: string, n = 7): Promise<RosterDay[]> {
  const days = Array.from({ length: n }, (_, i) => addDays(from, i))
  // Only weeks the owners/managers published are shown to the team.
  const mondays = [...new Set(days.map(mondayOf))]
  const [{ data: mine }, { data: all }, { data: pub }] = await Promise.all([
    supabase.from('roster').select('work_date, shift_code, shift_types(code, start_time, end_time, break_minutes, start2, end2)').eq('user_id', userId).gte('work_date', days[0]).lte('work_date', days[n - 1]),
    supabase.from('roster').select('work_date, shift_code, user_id, app_users(name)').gte('work_date', days[0]).lte('work_date', days[n - 1]).neq('user_id', userId),
    supabase.from('roster_weeks').select('week_start').in('week_start', mondays),
  ])
  const open = new Set(((pub ?? []) as any[]).map(p => String(p.week_start)))
  return days.map(day => {
    const r = open.has(mondayOf(day)) ? ((mine ?? []) as any[]).find(x => x.work_date === day) : undefined
    const mates = r ? ((all ?? []) as any[]).filter(x => x.work_date === day && x.shift_code === r.shift_code).map(x => x.app_users?.name).filter(Boolean) : []
    return { day, code: r?.shift_code ? String(r.shift_code).split('@')[0] : null, shift: (r?.shift_types as Shift) ?? null, mates }
  })
}
