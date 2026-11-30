import 'server-only'
import { supabaseConfigured } from './supabase'
import { HR_HEAD as H } from '@/agents/hr-head/definition'
import { addDays, dayName, headCheck, type Alarm, type Reading, type Readout } from './heads'
import { clashesOf, people, requestsBetween, teamBalances } from './hr/leave-board'

// The Head of HR: leave clashes coming up (max 1 per department per day), requests left
// waiting, and — from October — who still has lots of annual leave to clear.

export async function hrReadout(today: string): Promise<Readout> {
  const readings: Reading[] = []
  const alarms: Alarm[] = []
  if (!supabaseConfigured) return { readings, alarms }
  const [ppl, ahead, balances] = await Promise.all([
    people(),
    requestsBetween(today, addDays(today, H.clashAheadDays)),
    teamBalances(Number(today.slice(0, 4)), today),
  ])

  // ① Clashes coming up.
  const seen = new Set<string>()
  const clashes: string[] = []
  for (const r of ahead) for (const c of clashesOf(r, ahead, ppl)) {
    const key = [r.personId, c.personId].sort().join('-')
    if (seen.has(key)) continue
    seen.add(key)
    const me = ppl.find(p => p.id === r.personId)
    clashes.push(`${me?.name} + ${c.name} (${me?.dept}) on ${[...new Set(c.dates)].map(dayName).join(', ')}`)
  }
  readings.push({ kind: 'clash', label: `Leave clashes, next ${H.clashAheadDays} days`, value: clashes.length ? clashes.slice(0, 3).join('; ') : 'None', line: '0', state: clashes.length ? 'firing' : 'ok' })
  if (clashes.length) {
    alarms.push({
      key: `${H.key}:clash:${today}`, kind: 'clash', impact: 1000 * clashes.length,
      s: {
        title: `${clashes.length} leave clash${clashes.length > 1 ? 'es' : ''} coming up`,
        why: `${clashes.join('; ')}. Rule: max 1 person off per department per day.`,
        suggest: 'Ask one of each pair to move a day, or plan cover and the roster for those days.',
        task: `Sort leave clash: ${clashes[0]}`,
        to: 'Outlet Manager',
        draft: `Hi, we have a leave clash: ${clashes[0]}. Only 1 person per department can be off on a day. Can one of you move to another day? Thanks!`,
      },
    })
  }

  // ② Requests left waiting.
  const old = ahead.concat(await requestsBetween(addDays(today, H.clashAheadDays), addDays(today, 365)))
    .filter(r => r.status === 'pending' && r.createdAt && r.createdAt.slice(0, 10) <= addDays(today, -H.waitDays))
  const uniq = [...new Map(old.map(r => [r.id, r])).values()]
  readings.push({ kind: 'waiting', label: `Leave waiting ${H.waitDays}+ days`, value: `${uniq.length}`, line: '0', state: uniq.length ? 'firing' : 'ok' })
  if (uniq.length) {
    const who = uniq.slice(0, 3).map(r => `${ppl.find(p => p.id === r.personId)?.name} (${dayName(r.start)})`).join(', ')
    alarms.push({
      key: `${H.key}:waiting:${today}`, kind: 'waiting', impact: 500 * uniq.length,
      s: {
        title: `${uniq.length} leave request${uniq.length > 1 ? 's' : ''} still waiting`,
        why: `Waiting ${H.waitDays}+ days: ${who}. Staff plan around the answer.`,
        suggest: 'Open Leave → To approve and decide today.',
        task: `Decide leave: ${who}`,
        to: 'Owner',
        draft: `Hi, your leave request is being checked; you'll have an answer today. Thanks for waiting!`,
      },
    })
  }

  // ③ Year end: lots of annual leave still left.
  const month = Number(today.slice(5, 7))
  const lots = balances.filter(b => (b.left ?? 0) >= H.yearEndLeftDays)
  if (month >= H.yearEndFromMonth) {
    readings.push({ kind: 'yearend', label: `${H.yearEndLeftDays}+ days annual leave left`, value: lots.length ? lots.map(b => `${b.person.name} ${b.left}`).slice(0, 5).join(', ') : 'Nobody', line: `${H.yearEndLeftDays}`, state: lots.length ? 'firing' : 'ok' })
    if (lots.length) {
      const list = lots.map(b => `${b.person.name} (${b.person.dept}) ${b.left}`).join(', ')
      alarms.push({
        key: `${H.key}:yearend:${today.slice(0, 7)}`, kind: 'yearend', impact: 200 * lots.length,
        s: {
          title: `${lots.length} still have ${H.yearEndLeftDays}+ days of leave to clear`,
          why: `${list}. Leave doesn't carry forward; if they all wait for late December, departments clash.`,
          suggest: 'Ask them to book their days now, spread out (1 per department per day).',
          task: 'Get the team to book their remaining leave',
          to: 'Team group',
          draft: `Hi team, reminder: leave doesn't carry forward to next year. ${list} still have days left. Please apply in the app now (Me → My leave) and spread them out: only 1 person per department per day. Thanks!`,
        },
      })
    }
  } else {
    readings.push({ kind: 'yearend', label: 'Year-end leave check', value: `Starts in ${['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][H.yearEndFromMonth]}`, line: `${H.yearEndLeftDays}`, state: 'nodata' })
  }

  alarms.sort((a, b) => b.impact - a.impact)
  return { readings, alarms }
}

export const hrCheck = async (today: string) => headCheck(H, await hrReadout(today), today)
