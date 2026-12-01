'use server'

import { revalidatePath } from 'next/cache'
import { requireOwner, requireTab } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { todayISO } from '@/lib/records'

// Publish a week (Monday date): from then on the team sees it in their app. The roster
// can still be changed after; each change shows to that person straight away.
export async function publishWeek(weekStart: string, publish = true): Promise<Result> {
  const me = await requireTab('/team')
  if (!isDate(weekStart)) return { ok: false, message: 'Pick a week.' }
  const { error } = publish
    ? await supabase.from('roster_weeks').upsert({ week_start: weekStart, published_at: new Date().toISOString(), published_by: me.id })
    : await supabase.from('roster_weeks').delete().eq('week_start', weekStart)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/team')
  return { ok: true, message: publish ? 'Published. The team can see this week.' : 'Hidden from the team again.' }
}

type Result = { ok: boolean; message: string }
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)
const isTime = (t: string) => /^\d{2}:\d{2}$/.test(t)

export async function setShift(userId: number, day: string, code: string): Promise<Result> {
  await requireTab('/team') // supervisors and managers keep the roster too
  if (!isDate(day)) return { ok: false, message: 'Pick a day.' }
  const { error } = code
    ? await supabase.from('roster').upsert({ user_id: userId, work_date: day, shift_code: code })
    : await supabase.from('roster').delete().eq('user_id', userId).eq('work_date', day)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/team')
  return { ok: true, message: 'Saved.' }
}

export async function decideOvertime(id: number, approve: boolean): Promise<Result> {
  const owner = await requireTab('/team') // managers approve OT too
  const { error } = await supabase
    .from('ot_requests')
    .update({ status: approve ? 'approved' : 'denied', decided_by: owner.id })
    .eq('id', id)
    .eq('status', 'pending')
  if (error) return { ok: false, message: error.message }
  revalidatePath('/team')
  return { ok: true, message: approve ? 'Approved.' : 'Denied.' }
}

// A shift: one block with an optional break (e.g. 60 min), or a split shift with a
// second block (lunch and dinner); then the break is the gap between the blocks.
// Editing (`original` set): days before today keep the old times, so past attendance and
// lateness don't change. They move to an archived copy "F1@2026-12-02" (hidden from the
// lists); days from today follow the new times. A new code renames it everywhere.
export async function saveShiftType(code: string, start: string, end: string, breakMinutes = 0, start2 = '', end2 = '', original = ''): Promise<Result> {
  await requireOwner()
  const clean = code.trim().toUpperCase()
  if (!clean) return { ok: false, message: 'Give the shift a short code.' }
  if (clean.includes('@')) return { ok: false, message: 'The code cannot contain @.' }
  if (!isTime(start) || !isTime(end)) return { ok: false, message: 'Set the start and end time.' }
  const split = Boolean(start2 || end2)
  if (split && (!isTime(start2) || !isTime(end2))) return { ok: false, message: 'Set both times of the second block, or leave both empty.' }
  if (split && start2 <= end) return { ok: false, message: 'The second block must start after the first one ends.' }
  if (!Number.isFinite(breakMinutes) || breakMinutes < 0 || breakMinutes > 600) return { ok: false, message: 'Break is in minutes, 0 to 600.' }
  const next = {
    start_time: start, end_time: end, break_minutes: split ? 0 : Math.round(breakMinutes),
    start2: split ? start2 : null, end2: split ? end2 : null,
  }

  if (!original) {
    const { data: taken } = await supabase.from('shift_types').select('code').eq('code', clean).maybeSingle()
    if (taken) return { ok: false, message: `${clean} already exists. Tap Edit on it instead.` }
    const { error } = await supabase.from('shift_types').insert({ code: clean, ...next })
    if (error) return { ok: false, message: error.message }
    revalidatePath('/team')
    return { ok: true, message: 'Shift added.' }
  }

  const { data: old } = await supabase.from('shift_types').select('code, start_time, end_time, break_minutes, start2, end2').eq('code', original).maybeSingle()
  if (!old) return { ok: false, message: 'That shift is gone. Refresh the page.' }
  if (clean !== original) {
    const { data: taken } = await supabase.from('shift_types').select('code').eq('code', clean).maybeSingle()
    if (taken) return { ok: false, message: `${clean} already exists.` }
  }
  const t = (v: unknown) => (v == null ? null : String(v).slice(0, 5))
  const timesChanged = t(old.start_time) !== start || t(old.end_time) !== end || Number(old.break_minutes) !== next.break_minutes || t(old.start2) !== t(next.start2) || t(old.end2) !== t(next.end2)
  const today = todayISO()
  if (timesChanged) {
    const { count } = await supabase.from('roster').select('user_id', { count: 'exact', head: true }).eq('shift_code', original).lt('work_date', today)
    if (count) {
      const keep = `${clean}@${today}`
      const { error: e1 } = await supabase.from('shift_types').upsert({ code: keep, start_time: old.start_time, end_time: old.end_time, break_minutes: old.break_minutes, start2: old.start2, end2: old.end2, archived: true })
      if (e1) return { ok: false, message: e1.message }
      const { error: e2 } = await supabase.from('roster').update({ shift_code: keep }).eq('shift_code', original).lt('work_date', today)
      if (e2) return { ok: false, message: e2.message }
    }
  }
  // Renaming the code carries every remaining roster day with it (on update cascade).
  const { error } = await supabase.from('shift_types').update({ code: clean, ...next }).eq('code', original)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/team')
  return { ok: true, message: timesChanged ? 'Shift saved. Days from today use the new times; past days keep the old ones.' : 'Shift saved.' }
}

export async function saveShopPin(lat: number, lng: number, radius: number): Promise<Result> {
  await requireOwner()
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { ok: false, message: 'Those coordinates look wrong.' }
  }
  if (!Number.isFinite(radius) || radius < 10) return { ok: false, message: 'Use a radius of at least 10 metres.' }
  const { error } = await supabase.from('app_settings').upsert({ key: 'shop_pin', value: { lat, lng, radius } })
  if (error) return { ok: false, message: error.message }
  revalidatePath('/team')
  return { ok: true, message: 'Shop pin saved.' }
}
