'use server'

import { supabase } from '@/lib/supabase'
import { levelName } from '@/lib/access'
import { inviteByToken } from '@/lib/invites'
import { tellOwners } from '@/lib/notify'

type Result = { ok: boolean; message: string; loginId?: string }
const fail = (message: string): Result => ({ ok: false, message })
const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Someone opening their personal invite link (lib/invites.ts). The link is the
// permission: their login is made at the level the owner picked and tied to the Team
// profile the owner added. The owners hear about it on Telegram.
export async function signUp(token: string, input: { fullName: string; email: string; password: string; phone: string }): Promise<Result> {
  const invite = await inviteByToken(token)
  if (!invite) return fail('This invite link has been used or replaced. Ask your manager for a new one.')
  const name = clean(input.fullName).slice(0, 60)
  const email = input.email.trim().toLowerCase()
  const phone = clean(input.phone).slice(0, 20)
  if (name.length < 2) return fail('Type your full name.')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('Type a real email address. You log in with it.')
  if (input.password.length < 8) return fail('Your password needs at least 8 characters.')
  if (!/^\+?[\d\s-]{8,20}$/.test(phone)) return fail('Type your phone number, e.g. 012-345 6789.')

  const { data: taken } = await supabase.from('app_users').select('id').eq('email', email).maybeSingle()
  if (taken) return fail('That email already has a login. Use Log in, or Forgot password.')
  const { data: auth, error: authError } = await supabase.auth.admin.createUser({ email, password: input.password, email_confirm: true })
  if (authError || !auth.user) return fail(/already/i.test(authError?.message ?? '') ? 'That email already has a login. Use Log in, or Forgot password.' : 'Could not create your login. Try again.')
  const undoAuth = () => supabase.auth.admin.deleteUser(auth.user.id)

  const { data: user, error: userError } = await supabase.from('app_users').insert({
    auth_id: auth.user.id, email, name, role: invite.level, must_change_password: false, can_send_bills: false,
  }).select('id').single()
  if (userError) {
    await undoAuth()
    return fail(userError.code === '23505' ? 'That email already has a login. Use Log in, or Forgot password.' : 'Could not create your login. Try again.')
  }
  // Tie the login to their profile; only if nobody claimed it in the meantime.
  const { data: linked, error: personError } = await supabase.from('hr_people')
    .update({ user_id: user.id, phone, full_name: name }).eq('id', invite.personId).is('user_id', null).select('id')
  if (personError || !linked?.length) {
    await supabase.from('app_users').delete().eq('id', user.id)
    await undoAuth()
    return fail('This invite link has already been used. Ask your manager for a new one.')
  }
  await supabase.from('invites').update({ used_at: new Date().toISOString() }).eq('id', invite.id)

  await tellOwners(`🆕 <b>${esc(name)}</b> registered as ${levelName(invite.level)}${invite.title ? ` (${esc(invite.title)})` : ''}: ${esc(email)}, ${esc(phone)}.`).catch(() => {})
  return { ok: true, message: 'You are registered.', loginId: email }
}
