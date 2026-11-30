import 'server-only'
import { revalidatePath } from 'next/cache'
import { ownerChats } from '@/lib/notify'
import { supabase } from '@/lib/supabase'
import { sendWithButtons } from '@/lib/telegram'
import { clashesOf, people, requestsBetween, teamBalances, AL } from './leave-board'

// The HR head's notice on every new leave application: who, when, days left after,
// and any clash with someone in the same department, with Approve / Reject buttons.

const APP = 'https://cashflowos-mamalek-blush.vercel.app'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const span = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`)

export async function notifyNewLeave(requestId: number): Promise<void> {
  const { data: r } = await supabase.from('hr_leave_requests').select('id, version, person_id, leave_type, start_date, end_date, days, reason, status').eq('id', requestId).maybeSingle()
  if (!r || r.status !== 'pending') return
  const [ppl, all, types] = await Promise.all([
    people(),
    requestsBetween(r.start_date, r.end_date),
    supabase.from('hr_leave_types').select('code, name'),
  ])
  const me = ppl.find(p => p.id === r.person_id)
  const req = { id: r.id, version: r.version, personId: r.person_id, type: r.leave_type, start: r.start_date, end: r.end_date, days: Number(r.days), status: r.status, reason: r.reason, createdAt: '' }
  const clashes = clashesOf(req, all, ppl)
  const typeName = ((types.data ?? []) as any[]).find(t => t.code === r.leave_type)?.name ?? r.leave_type
  let left = ''
  if (r.leave_type === AL) {
    const b = (await teamBalances(Number(r.start_date.slice(0, 4)), r.start_date)).find(x => x.person.id === r.person_id)
    if (b?.left != null) left = `\nAnnual leave left after this: <b>${b.left - Number(r.days)}</b> of ${b.entitled}`
  }
  const clashText = clashes.length
    ? `\n\n⚠️ <b>Clash (${me?.dept ?? ''})</b>: ${clashes.map(c => `${esc(c.name)} ${c.status === 'approved' ? 'is off' : 'also asked for'} ${[...new Set(c.dates)].map(day).join(', ')}`).join('; ')}`
    : `\n\n✅ No clash in ${me?.dept ?? 'the department'}.`
  const text = `🌴 <b>Leave request</b> · ${esc(me?.name ?? `#${r.person_id}`)} (${me?.dept ?? ''})\n${typeName}: ${span(r.start_date, r.end_date)} · ${Number(r.days)} day${Number(r.days) === 1 ? '' : 's'}` +
    `${r.reason ? `\nReason: ${esc(r.reason)}` : ''}${left}${clashText}\n${APP}/hr?tab=approve`
  const buttons = [[
    { text: clashes.length ? 'Approve anyway' : 'Approve', callback_data: `lv:${r.id}:${r.version}:a` },
    { text: 'Reject', callback_data: `lv:${r.id}:${r.version}:r` },
  ]]
  for (const chat of await ownerChats()) await sendWithButtons(chat, text, buttons).catch(e => console.error('[CFO] leave notice failed:', e))
}

// Approve / Reject from the Telegram notice (owners only, checked by the webhook).
export async function decideLeaveAs(id: number, version: number, approve: boolean, actor: number | null): Promise<{ ok: boolean; message: string }> {
  const { data, error } = await supabase.rpc('hr_decide_leave', { p_request: id, p_version: version, p_approve: approve, p_actor: actor, p_note: 'Decided on Telegram' })
  if (error) return { ok: false, message: error.message }
  if (data !== 'ok') return { ok: false, message: data === 'stale' ? 'It changed since; open the app.' : 'Already decided.' }
  revalidatePath('/hr', 'layout'); revalidatePath('/me/leave')
  return { ok: true, message: approve ? '✅ Leave approved.' : '❌ Leave rejected.' }
}
