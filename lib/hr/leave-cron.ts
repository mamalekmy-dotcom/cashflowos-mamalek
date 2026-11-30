import 'server-only'
import { supabase } from '@/lib/supabase'
import { sendMessage } from '@/lib/telegram'
import { datesBetween } from './rules'
import { entitlementFor, people, requestsBetween, AL } from './leave-board'

// Two morning jobs for leave (run from /api/cron-daily):
//  • Monday: who's off this week, by department, to the team group.
//  • 1 January: fresh annual leave for everyone (years of service), no carry forward.

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })

function teamChats(): string[] {
  const groups = (process.env.TELEGRAM_TEAM_CHAT_IDS || '').split(',').map(s => s.trim()).filter(s => /^-\d+$/.test(s))
  return groups.length ? groups : [process.env.OWNER_CHAT_ID?.trim()].filter(Boolean) as string[]
}

export async function weeklyLeave(today: string): Promise<number> {
  const end = addDays(today, 6)
  const [ppl, reqs] = await Promise.all([people(), requestsBetween(today, end)])
  const approved = reqs.filter(r => r.status === 'approved')
  const lines: string[] = []
  for (const dept of ['FOH', 'BOH', 'Other']) {
    const mine = approved.filter(r => ppl.find(p => p.id === r.personId)?.dept === dept)
    if (!mine.length && dept === 'Other') continue
    const items = mine.map(r => {
      const ds = datesBetween(r.start, r.end).filter(d => d >= today && d <= end)
      return `${ppl.find(p => p.id === r.personId)?.name} ${ds.length > 1 ? `${day(ds[0])}–${day(ds[ds.length - 1])}` : day(ds[0])}`
    })
    lines.push(`<b>${dept}</b>: ${items.length ? items.join(', ') : 'nobody off'}`)
  }
  const text = `🌴 <b>Leave this week</b> (${day(today)} – ${day(end)})\n${lines.join('\n')}\n\nApply in the app: Me → My leave, at least 7 days ahead. Only 1 person per department per day.`
  const sends = await Promise.allSettled(teamChats().map(id => sendMessage(id, text)))
  return sends.filter(s => s.status === 'fulfilled').length
}

// Annual leave for the new year: 8 / 12 / 16 by years of service (a share for joiners).
// Skips anyone who already has this year's entitlement, so it's safe to run twice.
export async function grantYear(year: number): Promise<number> {
  const [ppl, { data: have }] = await Promise.all([
    people(),
    supabase.from('hr_leave_ledger').select('person_id').eq('year', year).eq('leave_type', AL).eq('kind', 'entitlement'),
  ])
  const done = new Set(((have ?? []) as any[]).map(r => r.person_id))
  const rows = ppl.filter(p => !done.has(p.id)).map(p => ({
    person_id: p.id, leave_type: AL, year, delta: entitlementFor(p.joinDate, year), kind: 'entitlement',
    note: `Annual leave ${year} (years of service${p.joinDate ? `, joined ${p.joinDate}` : ', no join date: 8 days'})`,
  }))
  if (!rows.length) return 0
  const { error } = await supabase.from('hr_leave_ledger').insert(rows)
  if (error) throw new Error(error.message)
  return rows.length
}
