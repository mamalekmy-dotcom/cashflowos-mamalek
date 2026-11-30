'use server'

import { revalidatePath } from 'next/cache'
import { requireOwner } from '@/lib/auth'
import { POSITIONS, nextStaffNo } from '@/lib/hr/rules'
import { inviteUrl, isLevel, newInvite } from '@/lib/invites'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'

type Result = { ok: boolean; message: string; link?: string; id?: number }
const fail = (message: string): Result => ({ ok: false, message })
const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()

// + Add, like Escor: name, level and job title. Makes their Team profile and their own
// invite link; they set their login from the link.
export async function addPerson(input: { name: string; level: string; title: string; phone: string }): Promise<Result> {
  const owner = await requireOwner()
  const name = clean(input.name).slice(0, 60)
  const title = clean(input.title).slice(0, 40)
  const phone = clean(input.phone).slice(0, 20)
  if (name.length < 2) return fail('Type their name.')
  if (!isLevel(input.level)) return fail('Pick Crew, Supervisor or Manager.')
  if (phone && !/^\+?[\d\s-]{8,20}$/.test(phone)) return fail('That phone number doesn\'t look right.')
  const { data: nos } = await supabase.from('hr_people').select('staff_no').not('staff_no', 'is', null)
  const { data: person, error } = await supabase.from('hr_people').insert({
    full_name: name, position: title || null, department: POSITIONS.find(p => p.label === title)?.department ?? null,
    phone: phone || null, join_date: todayISO(), staff_no: nextStaffNo((nos ?? []).map(p => p.staff_no)),
  }).select('id').single()
  if (error) return fail(error.message)
  const token = await newInvite(person.id, input.level, owner.id)
  revalidatePath('/people')
  return { ok: true, message: `${name} added. Send them their link.`, link: inviteUrl(token), id: person.id }
}

// A new link for someone not registered yet (the old link stops working). Also how the
// level is changed before they register.
export async function sendInvite(personId: number, level: string): Promise<Result> {
  const owner = await requireOwner()
  const { data: p } = await supabase.from('hr_people').select('user_id').eq('id', personId).maybeSingle()
  if (!p) return fail('Person not found.')
  if (p.user_id) return fail('They already have a login. Use Login & access.')
  try {
    const { count } = await supabase.from('invites').select('id', { count: 'exact', head: true }).eq('person_id', personId).is('used_at', null)
    const token = await newInvite(personId, level, owner.id)
    revalidatePath('/people')
    return { ok: true, message: count ? 'New link made. The old one no longer works.' : 'Link made. Send it to them.', link: inviteUrl(token) }
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Could not make the link.')
  }
}
