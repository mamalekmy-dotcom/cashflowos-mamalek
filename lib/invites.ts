import 'server-only'
import { randomBytes } from 'crypto'
import { supabase } from './supabase'

// Personal invite links, like Escor: an owner adds someone (name, level, job title), the
// app makes a link only for them, /join/<token>. They open it, set their email and
// password, and their login is made at that level and tied to their Team profile.
// One open link per person; sending a new one retires the old.

export const APP_URL = 'https://cashflowos-mamalek-blush.vercel.app'
export const inviteUrl = (token: string) => `${APP_URL}/join/${token}`
export const LEVEL_KEYS = ['manager', 'supervisor', 'crew'] as const
export const isLevel = (s: string): s is (typeof LEVEL_KEYS)[number] => (LEVEL_KEYS as readonly string[]).includes(s)

export type OpenInvite = { token: string; level: string; created_at: string }

export async function openInvites(): Promise<Map<number, OpenInvite>> {
  const { data } = await supabase.from('invites').select('person_id, token, level, created_at').is('used_at', null).order('created_at')
  return new Map(((data ?? []) as any[]).map(i => [Number(i.person_id), { token: i.token, level: i.level, created_at: i.created_at }]))
}

export async function newInvite(personId: number, level: string, by: number): Promise<string> {
  if (!isLevel(level)) throw new Error('Pick Crew, Supervisor or Manager.')
  await supabase.from('invites').delete().eq('person_id', personId).is('used_at', null)
  const token = randomBytes(12).toString('base64url')
  const { error } = await supabase.from('invites').insert({ token, person_id: personId, level, created_by: by })
  if (error) throw new Error(error.message)
  return token
}

export type InviteForJoin = { id: number; personId: number; level: string; name: string; phone: string; title: string }

// An open invite whose person has no login yet. Null = used, replaced, or unknown.
export async function inviteByToken(token: string): Promise<InviteForJoin | null> {
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) return null
  const { data } = await supabase.from('invites')
    .select('id, person_id, level, used_at, hr_people(full_name, phone, position, user_id)').eq('token', token).maybeSingle()
  const p = (data as any)?.hr_people
  if (!data || data.used_at || !p || p.user_id) return null
  return { id: Number(data.id), personId: Number(data.person_id), level: String(data.level), name: String(p.full_name ?? ''), phone: String(p.phone ?? ''), title: String(p.position ?? '') }
}
