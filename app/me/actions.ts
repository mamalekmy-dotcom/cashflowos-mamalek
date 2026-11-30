'use server'

import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { dictFor, LANGS } from '@/lib/i18n'
import { tellOwners } from '@/lib/notify'
import { todayISO } from '@/lib/records'
import { saveDocFile } from '@/lib/stock-sheet'
import { supabase } from '@/lib/supabase'

// Everything a crew member does from their own pages: profile, language, claims, MC and
// problem reports. Each action checks who is asking; nobody acts for someone else.

type Result = { ok: boolean; message: string }
const APP = 'https://cashflowos-mamalek-blush.vercel.app'
const clean = (s: unknown) => String(s ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
const MAX_BYTES = 8 * 1024 * 1024

async function me() {
  const user = await getCurrentUser()
  if (!user) throw new Error('Please log in again.')
  return user
}

// A photo or PDF from a form into the vault bucket. Null when none was attached.
async function store(file: unknown, folder: string): Promise<{ path: string; mime: string; bytes: Buffer } | null> {
  if (!(file instanceof File) || !file.size) return null
  if (file.size > MAX_BYTES) throw new Error('That file is too big (8 MB max).')
  if (!/^image\/|^application\/pdf$/.test(file.type)) throw new Error('Send a photo or a PDF.')
  const bytes = Buffer.from(await file.arrayBuffer())
  const ext = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg'
  const path = `${folder}/${randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('vault').upload(path, bytes, { contentType: file.type })
  if (error) throw new Error(error.message)
  return { path, mime: file.type, bytes }
}

const fail = (e: unknown): Result => ({ ok: false, message: e instanceof Error ? e.message : 'Something went wrong. Try again.' })

export async function saveProfile(form: FormData): Promise<Result> {
  try {
    const user = await me()
    const t = dictFor(user.lang)
    const name = clean(form.get('name')).slice(0, 60)
    const phone = clean(form.get('phone')).slice(0, 20)
    if (name.length < 2) return { ok: false, message: t['profile.name'] }
    if (phone && !/^\+?[\d\s-]{8,20}$/.test(phone)) return { ok: false, message: `${t['profile.mobile']}: 012-345 6789` }
    const photo = await store(form.get('photo'), 'profiles')
    const { error } = await supabase.from('app_users').update({ name, ...(photo ? { photo_path: photo.path } : {}) }).eq('id', user.id)
    if (error) return { ok: false, message: error.message }
    await supabase.from('hr_people').update({ phone: phone || null }).eq('user_id', user.id)
    revalidatePath('/me', 'layout')
    return { ok: true, message: t['common.saved'] }
  } catch (e) { return fail(e) }
}

export async function setLanguage(lang: string): Promise<Result> {
  try {
    const user = await me()
    if (!LANGS.some(l => l.key === lang)) return { ok: false, message: 'Unknown language' }
    const { error } = await supabase.from('app_users').update({ lang }).eq('id', user.id)
    if (error) return { ok: false, message: error.message }
    revalidatePath('/', 'layout')
    return { ok: true, message: dictFor(lang)['common.saved'] }
  } catch (e) { return fail(e) }
}

// Money they paid for the shop. Lands in Claims & MC (status new) and the Doc Center
// Claim folder; owners get a Telegram.
export async function submitClaim(form: FormData): Promise<Result> {
  try {
    const user = await me()
    const t = dictFor(user.lang)
    const amount = Math.round(Number(form.get('amount')) * 100) / 100
    const note = clean(form.get('note')).slice(0, 200)
    const date = clean(form.get('date')) || todayISO()
    if (!(amount > 0 && amount < 100000)) return { ok: false, message: t['claim.amount'] }
    if (!note) return { ok: false, message: t['claim.note'] }
    if (!isDate(date)) return { ok: false, message: t['claim.date'] }
    const file = await store(form.get('photo'), 'claims')
    if (!file) return { ok: false, message: t['claim.receipt'] }
    const { data: doc, error } = await supabase.from('documents').insert({
      kind: 'claim', category: 'claim', status: 'new', amount, doc_date: date, note, title: `Claim: ${note}`,
      storage_path: file.path, mime: file.mime, created_by: user.id,
    }).select('id').single()
    if (error) return { ok: false, message: error.message }
    // A copy to Drive (Doc Center › Claim) after the reply, so the crew isn't kept waiting.
    after(() => saveDocFile({ photo: { base64: file.bytes.toString('base64'), mime: file.mime }, date, folder: 'Claim', title: `${user.name} ${note}`, total: amount })
      .then(async r => { await supabase.from('documents').update({ drive_id: r.fileId, drive_link: r.link }).eq('id', doc.id) })
      .catch(e => console.error('[CFO] claim to Drive failed:', e)))
    await tellOwners(`🧾 <b>New claim</b> from ${esc(user.name)}: RM ${amount.toFixed(2)}, ${esc(note)} (${date}).\nApprove: ${APP}/claims`).catch(() => {})
    revalidatePath('/me/requests'); revalidatePath('/claims')
    return { ok: true, message: t['claim.sent'] }
  } catch (e) { return fail(e) }
}

// An MC. Once an owner approves it on Claims & MC, it's recorded as medical leave.
export async function submitMC(form: FormData): Promise<Result> {
  try {
    const user = await me()
    if (user.role !== 'owner') return { ok: false, message: 'Not available.' } // leave/MC off for the team for now
    const t = dictFor(user.lang)
    const from = clean(form.get('from'))
    const to = clean(form.get('to')) || from
    if (!isDate(from) || !isDate(to) || to < from) return { ok: false, message: `${t['mc.from']} / ${t['mc.to']}` }
    const file = await store(form.get('photo'), 'mc')
    if (!file) return { ok: false, message: t['mc.photo'] }
    const note = clean(form.get('note')).slice(0, 200)
    const { data: doc, error } = await supabase.from('documents').insert({
      kind: 'other', category: 'mc', status: 'new', doc_date: from, start_date: from, end_date: to, note: note || null,
      title: `MC ${from}${to !== from ? ` to ${to}` : ''}`, storage_path: file.path, mime: file.mime, created_by: user.id,
    }).select('id').single()
    if (error) return { ok: false, message: error.message }
    after(() => saveDocFile({ photo: { base64: file.bytes.toString('base64'), mime: file.mime }, date: from, folder: 'Other', title: `MC ${user.name}`, total: null })
      .then(async r => { await supabase.from('documents').update({ drive_id: r.fileId, drive_link: r.link }).eq('id', doc.id) })
      .catch(e => console.error('[CFO] MC to Drive failed:', e)))
    await tellOwners(`🩺 <b>MC</b> from ${esc(user.name)}: ${from}${to !== from ? ` to ${to}` : ''}.\nApprove: ${APP}/claims`).catch(() => {})
    revalidatePath('/me/requests'); revalidatePath('/claims')
    return { ok: true, message: t['mc.sent'] }
  } catch (e) { return fail(e) }
}

// Broken equipment, stock out… To the owners on Telegram, and onto the Tasks board as A1.
export async function reportProblem(form: FormData): Promise<Result> {
  try {
    const user = await me()
    const t = dictFor(user.lang)
    const note = clean(form.get('note')).slice(0, 300)
    if (note.length < 3) return { ok: false, message: t['problem.what'] }
    const file = await store(form.get('photo'), 'problems')
    const { error } = await supabase.from('records').insert({
      title: `⚠️ ${note} (from ${user.name})`, category: 'task', status: 'open', due_date: todayISO(),
      meta: { rank: 'A1', owner: user.name, problem: true, photo: file?.path ?? null },
    })
    if (error) return { ok: false, message: error.message }
    let link = ''
    if (file) {
      const { data } = await supabase.storage.from('vault').createSignedUrl(file.path, 7 * 86_400)
      if (data?.signedUrl) link = `\nPhoto: ${data.signedUrl}`
    }
    await tellOwners(`⚠️ <b>Problem reported</b> by ${esc(user.name)}:\n${esc(note)}${link}\nOn the Tasks board: ${APP}/tasks`).catch(() => {})
    revalidatePath('/tasks')
    return { ok: true, message: t['problem.sent'] }
  } catch (e) { return fail(e) }
}
