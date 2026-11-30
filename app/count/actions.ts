'use server'

import { revalidatePath } from 'next/cache'
import { accessLevel } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import { todayISO } from '@/lib/records'
import { countMonthFor, finalQty, loadCount } from '@/lib/stock-count'
import { syncStockSheet } from '@/lib/stock-import'
import { repairMonth, writeClosing } from '@/lib/stock-sheet'
import { supabase } from '@/lib/supabase'

type Result = { ok: boolean; message: string }
const MONTH = /^\d{4}-\d{2}$/

async function isClosed(month: string) {
  const { data } = await supabase.from('stock_closed').select('month').eq('month', month).maybeSingle()
  return !!data
}

// One item's count, saved as it's typed. Empty = not counted yet.
export async function saveCount(month: string, row: number, item: string, section: string, qty: string): Promise<Result> {
  const user = await getCurrentUser()
  if (!user || accessLevel(user, '/count') !== 'edit') return { ok: false, message: 'No access.' }
  if (!MONTH.test(month) || !Number.isInteger(row)) return { ok: false, message: 'Bad item.' }
  if (user.role !== 'owner') {
    if ((await countMonthFor(user.id, todayISO())) !== month) return { ok: false, message: 'This count is closed.' }
    // No section given = they may count every section.
    const { data } = await supabase.from('stock_count_sections').select('section').eq('user_id', user.id)
    if (data?.length && !data.some(d => d.section === section)) return { ok: false, message: 'This section is not yours to count.' }
  }
  if (await isClosed(month)) return { ok: false, message: 'Already approved. Ask the owner to reopen it.' }
  const text = qty.trim()
  if (!text) {
    const { error } = await supabase.from('stock_count_entries').delete().eq('month', month).eq('row_no', row)
    return error ? { ok: false, message: error.message } : { ok: true, message: 'Cleared' }
  }
  const n = Number(text)
  if (!Number.isFinite(n) || n < 0 || n > 100000) return { ok: false, message: 'Type a number, like 2 or 0.5' }
  const { error } = await supabase.from('stock_count_entries').upsert({
    month, row_no: row, item, section, qty: n, counted_by: user.id, counted_at: new Date().toISOString(),
  })
  return error ? { ok: false, message: error.message } : { ok: true, message: 'Saved' }
}

// Owner: who counts which section.
export async function setSectionCounter(section: string, userId: number, on: boolean): Promise<Result> {
  const user = await getCurrentUser()
  if (user?.role !== 'owner') return { ok: false, message: 'Owners only.' }
  const { error } = on
    ? await supabase.from('stock_count_sections').upsert({ section, user_id: userId })
    : await supabase.from('stock_count_sections').delete().eq('section', section).eq('user_id', userId)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/count')
  return { ok: true, message: 'Saved' }
}

// Owner: approve the count. Fixes the month tab's lost totals/opening first, writes every
// item's closing quantity into the sheet (and next month's opening), marks the month
// counted so COGS locks, then reloads the sheet into the app.
export async function approveCount(month: string): Promise<Result> {
  const user = await getCurrentUser()
  if (user?.role !== 'owner') return { ok: false, message: 'Owners only.' }
  if (!MONTH.test(month)) return { ok: false, message: 'Pick a month.' }
  if (await isClosed(month)) return { ok: false, message: 'Already approved.' }
  try {
    const data = await loadCount(month)
    const missing = data.rows.filter(r => finalQty(r) == null)
    if (missing.length) return { ok: false, message: `${missing.length} item${missing.length > 1 ? 's' : ''} not counted yet: ${missing.slice(0, 5).map(r => r.name).join(', ')}${missing.length > 5 ? '…' : ''}` }
    await repairMonth(month)
    const out = await writeClosing(month, data.rows.map(r => ({ row: r.row, name: r.name, qty: finalQty(r)! })))
    if (out.missing.length) return { ok: false, message: `The sheet changed while counting. Not found: ${out.missing.slice(0, 5).join(', ')}. Nothing was locked; reload and try again.` }
    const { error } = await supabase.from('stock_closed').upsert({ month, closed_by: user.id, closed_at: new Date().toISOString() })
    if (error) return { ok: false, message: error.message }
    let synced = ''
    try { const s = await syncStockSheet(); synced = s.saved.includes(month) ? ' COGS updated.' : ' COGS updates on the morning sync.' } catch { synced = ' COGS updates on the morning sync.' }
    revalidatePath('/count'); revalidatePath('/cogs')
    return { ok: true, message: `Approved. ${out.written} items written to ${out.tab} CLOSING${out.carried ? `, and carried to next month's opening` : ''}.${synced}` }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Approve failed.' }
  }
}

// Owner: undo an approval so the count can be changed (the sheet keeps the numbers
// until the next Approve overwrites them).
export async function reopenCount(month: string): Promise<Result> {
  const user = await getCurrentUser()
  if (user?.role !== 'owner') return { ok: false, message: 'Owners only.' }
  const { error } = await supabase.from('stock_closed').delete().eq('month', month)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/count'); revalidatePath('/cogs')
  return { ok: true, message: 'Reopened. Fix the numbers, then approve again.' }
}
