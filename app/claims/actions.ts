'use server'

import { revalidatePath } from 'next/cache'
import { requireOwner } from '@/lib/auth'
import { countRules } from '@/lib/hr/guard'
import { leaveDays } from '@/lib/hr/rules'
import { supabase } from '@/lib/supabase'

type Result = { ok: boolean; message: string }
const refresh = () => { revalidatePath('/claims'); revalidatePath('/me/requests'); revalidatePath('/docs') }

async function load(id: number) {
  const { data } = await supabase.from('documents').select('id, category, status, created_by, start_date, end_date, doc_date').eq('id', id).maybeSingle()
  return data as any
}

// Claims: Approve, then add to this month's salary (status paid, paid_at = when). Claims
// are paid with salary, so they never become a cost in the FLR / Management reports.
export async function decideClaim(id: number, action: 'approve' | 'paid' | 'reject'): Promise<Result> {
  const owner = await requireOwner()
  const doc = await load(id)
  if (!doc || doc.category !== 'claim') return { ok: false, message: 'Claim not found.' }
  if (doc.status === 'paid') return { ok: false, message: 'Already paid.' }
  const status = action === 'approve' ? 'approved' : action === 'paid' ? 'paid' : 'rejected'
  const { error } = await supabase.from('documents').update({
    status, decided_by: owner.id, ...(status === 'paid' ? { paid_at: new Date().toISOString() } : {}),
  }).eq('id', id)
  if (error) return { ok: false, message: error.message }
  refresh()
  return { ok: true, message: status === 'paid' ? "Added to this month's salary." : status === 'approved' ? 'Approved. Add it to their salary when you do payroll.' : 'Rejected.' }
}

// MC: Approve records it as approved medical leave (MC) on their HR leave, so their MC
// count goes down by itself. Reject leaves HR untouched.
export async function decideMC(id: number, approve: boolean): Promise<Result> {
  const owner = await requireOwner()
  const doc = await load(id)
  if (!doc || doc.category !== 'mc') return { ok: false, message: 'MC not found.' }
  if (doc.status !== 'new') return { ok: false, message: 'Already decided.' }
  if (!approve) {
    await supabase.from('documents').update({ status: 'rejected', decided_by: owner.id }).eq('id', id)
    refresh()
    return { ok: true, message: 'Rejected.' }
  }
  const { data: person } = await supabase.from('hr_people').select('id').eq('user_id', doc.created_by).maybeSingle()
  if (!person) return { ok: false, message: 'This login has no Team profile, so the MC can\'t go on their leave. Link them on Team first.' }
  const start = doc.start_date ?? doc.doc_date
  const end = doc.end_date ?? start
  const [rules, { data: hols }] = await Promise.all([
    countRules(),
    supabase.from('hr_holidays').select('day').gte('day', start).lte('day', end),
  ])
  const days = leaveDays(start, end, 'full', 'full', rules, (hols ?? []).map(h => h.day as string))
  const { data: req, error } = await supabase.from('hr_leave_requests').insert({
    person_id: person.id, leave_type: 'MC', start_date: start, end_date: end, start_part: 'full', end_part: 'full',
    days, reason: 'MC sent from the app (Claims & MC)', created_by: owner.id,
  }).select('id, version').single()
  if (error) return { ok: false, message: error.code === '23P01' ? 'They already have leave on some of those dates.' : error.message }
  const { data: outcome, error: decideError } = await supabase.rpc('hr_decide_leave', {
    p_request: req.id, p_version: req.version, p_approve: true, p_actor: owner.id, p_note: 'MC approved in Claims & MC',
  })
  if (decideError || outcome !== 'ok') return { ok: false, message: decideError?.message ?? 'Leave not saved.' }
  await supabase.from('documents').update({ status: 'approved', decided_by: owner.id, leave_request_id: req.id }).eq('id', id)
  refresh(); revalidatePath('/hr', 'layout')
  return { ok: true, message: `Approved: ${days} day${days === 1 ? '' : 's'} of medical leave recorded.` }
}
