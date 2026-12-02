'use server'

import { revalidatePath } from 'next/cache'
import { accessLevel } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import { categoryNamed } from '@/lib/expenses'
import { supabase } from '@/lib/supabase'

type Result = { ok: boolean; message: string }

async function editor() {
  const user = await getCurrentUser()
  return user && accessLevel(user, '/mgmt') === 'edit' ? user : null
}

// The month's fixed costs keyed in by hand, one amount per category.
export async function saveMonthExpenses(month: string, amounts: { id: number; amount: number }[]): Promise<Result> {
  const user = await editor()
  if (!user) return { ok: false, message: 'You do not have access to this.' }
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, message: 'Pick a month.' }
  if (amounts.some(a => !Number.isFinite(a.amount) || a.amount < 0)) return { ok: false, message: 'Amounts must be numbers.' }
  const now = new Date().toISOString()
  const keep = amounts.filter(a => a.amount > 0)
  const drop = amounts.filter(a => a.amount === 0).map(a => a.id)
  if (keep.length) {
    const { error } = await supabase.from('monthly_expenses').upsert(
      keep.map(a => ({ month, category_id: a.id, amount: a.amount, updated_by: user.id, updated_at: now })),
    )
    if (error) return { ok: false, message: error.message }
  }
  if (drop.length) await supabase.from('monthly_expenses').delete().eq('month', month).in('category_id', drop)
  revalidatePath('/mgmt')
  return { ok: true, message: 'Saved.' }
}

export async function addCategory(name: string): Promise<Result> {
  if (!(await editor())) return { ok: false, message: 'You do not have access to this.' }
  const cat = await categoryNamed(name)
  if (!cat) return { ok: false, message: 'Type a name.' }
  revalidatePath('/mgmt')
  return { ok: true, message: `${cat.name} added.` }
}

// Rewrites the Google Sheet copy now, instead of waiting for the morning.
export async function refreshSheet(): Promise<Result> {
  if (!(await editor())) return { ok: false, message: 'You do not have access to this.' }
  const { pushMgmtSheet } = await import('@/lib/mgmt')
  const { todayISO } = await import('@/lib/records')
  try {
    const res = await pushMgmtSheet(todayISO())
    return { ok: true, message: `Google Sheet updated: ${res.months} months.` }
  } catch (e: any) {
    return { ok: false, message: `Could not update the Google Sheet: ${e?.message || e}` }
  }
}

// ---------------------------------------------------------------- Management Report v2
const GROUP_KEYS = ['labour', 'rental', 'utilities', 'marketing', 'operating', 'professional', 'other']
const SALES_KEYS = ['gross_sales', 'discount', 'voids', 'refund', 'dine_in', 'dine_out', 'delivery', 'service_charge', 'sst', 'pax', 'opening_stock', 'purchase', 'closing_stock'] as const
const toNum = (v: unknown) => (v === '' || v == null ? null : Number(String(v).replace(/,/g, '')))

// The monthly form: every line's keyed amount (empty = none), salaries and premise rent
// (kept with the FLR figures), and any sales / COGS figure keyed over the POS and stock sheet.
export async function saveMonthForm(month: string, form: { lines: { id: number; amount: string }[]; labour: string; rent: string; sales: Record<string, string> }): Promise<Result> {
  const user = await editor()
  if (!user) return { ok: false, message: 'You do not have access to this.' }
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, message: 'Pick a month.' }
  const bad = [...form.lines.map(l => l.amount), form.labour, form.rent, ...Object.values(form.sales)].find(v => v !== '' && v != null && !Number.isFinite(toNum(v)))
  if (bad !== undefined) return { ok: false, message: `"${bad}" is not a number.` }
  const now = new Date().toISOString()
  const keep = form.lines.filter(l => l.amount !== '' && toNum(l.amount) !== null)
  const drop = form.lines.filter(l => l.amount === '').map(l => l.id)
  if (keep.length) {
    const { error } = await supabase.from('monthly_expenses').upsert(keep.map(l => ({ month, category_id: l.id, amount: toNum(l.amount), updated_by: user.id, updated_at: now })))
    if (error) return { ok: false, message: error.message }
  }
  if (drop.length) await supabase.from('monthly_expenses').delete().eq('month', month).in('category_id', drop)
  if (form.labour !== '' || form.rent !== '') {
    const { data: was } = await supabase.from('monthly_costs').select('labour, rent').eq('month', month).maybeSingle()
    const { error } = await supabase.from('monthly_costs').upsert({
      month, labour: form.labour !== '' ? toNum(form.labour) : Number(was?.labour ?? 0), rent: form.rent !== '' ? toNum(form.rent) : Number(was?.rent ?? 0),
      updated_by: user.id, updated_at: now,
    })
    if (error) return { ok: false, message: error.message }
  }
  const sales = Object.fromEntries(SALES_KEYS.map(k => [k, toNum(form.sales[k])]))
  if (Object.values(sales).some(v => v !== null)) {
    const { error } = await supabase.from('pnl_month').upsert({ month, ...sales, source: 'manual', updated_by: user.id, updated_at: now })
    if (error) return { ok: false, message: error.message }
  } else {
    await supabase.from('pnl_month').delete().eq('month', month).eq('source', 'manual')
  }
  revalidatePath('/mgmt', 'layout')
  return { ok: true, message: 'Saved.' }
}

// ---- Lines (Settings): add, rename, move to another group, reorder, remove.
async function owner() {
  const user = await getCurrentUser()
  return user?.role === 'owner' ? user : null
}

export async function addLine(name: string, grp: string, carry: boolean): Promise<Result> {
  if (!(await owner())) return { ok: false, message: 'Only owners change the lines.' }
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!clean) return { ok: false, message: 'Type a name.' }
  if (!GROUP_KEYS.includes(grp)) return { ok: false, message: 'Pick a group.' }
  const { data: same } = await supabase.from('expense_categories').select('id, active').ilike('name', clean).maybeSingle()
  if (same) {
    await supabase.from('expense_categories').update({ active: true, grp, carry }).eq('id', same.id)
  } else {
    const { data: last } = await supabase.from('expense_categories').select('sort').eq('grp', grp).order('sort', { ascending: false }).limit(1)
    const { error } = await supabase.from('expense_categories').insert({ name: clean, grp, carry, sort: (Number(last?.[0]?.sort) || 0) + 5 })
    if (error) return { ok: false, message: error.message }
  }
  revalidatePath('/mgmt', 'layout')
  return { ok: true, message: `${clean} added.` }
}

// Renaming also renames it on bills already filed and on suppliers' habits, so nothing
// drops off the report.
export async function updateLine(id: number, patch: { name: string; grp: string; carry: boolean }): Promise<Result> {
  if (!(await owner())) return { ok: false, message: 'Only owners change the lines.' }
  const clean = patch.name.replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!clean) return { ok: false, message: 'Type a name.' }
  if (!GROUP_KEYS.includes(patch.grp)) return { ok: false, message: 'Pick a group.' }
  const { data: was } = await supabase.from('expense_categories').select('name').eq('id', id).maybeSingle()
  if (!was) return { ok: false, message: 'That line is gone.' }
  const { error } = await supabase.from('expense_categories').update({ name: clean, grp: patch.grp, carry: patch.carry }).eq('id', id)
  if (error) return { ok: false, message: error.code === '23505' ? 'Another line already has that name.' : error.message }
  if (was.name !== clean) {
    const { data: recs } = await supabase.from('records').select('id, meta').eq('category', 'cash_out')
    for (const r of (recs ?? []) as any[]) {
      if (String(r.meta?.expense ?? '').toLowerCase() === was.name.toLowerCase()) {
        await supabase.from('records').update({ meta: { ...r.meta, expense: clean } }).eq('id', r.id)
      }
    }
    await supabase.from('expense_habits').update({ category: clean }).eq('category', was.name)
  }
  revalidatePath('/mgmt', 'layout')
  return { ok: true, message: 'Saved.' }
}

export async function moveLine(id: number, dir: -1 | 1): Promise<Result> {
  if (!(await owner())) return { ok: false, message: 'Only owners change the lines.' }
  const { data: me } = await supabase.from('expense_categories').select('id, grp, sort').eq('id', id).maybeSingle()
  if (!me) return { ok: false, message: 'That line is gone.' }
  const { data: list } = await supabase.from('expense_categories').select('id, sort').eq('grp', me.grp).eq('active', true).order('sort').order('name')
  const rows = (list ?? []) as { id: number; sort: number }[]
  const at = rows.findIndex(r => r.id === id)
  if (!rows[at + dir]) return { ok: true, message: '' }
  // Re-number the whole group so equal sort values never get stuck.
  const ordered = [...rows]
  ;[ordered[at], ordered[at + dir]] = [ordered[at + dir], ordered[at]]
  await Promise.all(ordered.map((r, i) => supabase.from('expense_categories').update({ sort: (GROUP_KEYS.indexOf(me.grp) + 1) * 100 + i * 5 }).eq('id', r.id)))
  revalidatePath('/mgmt', 'layout')
  return { ok: true, message: '' }
}

// A line with history is hidden (its past amounts stay on old months); an unused one is deleted.
export async function removeLine(id: number): Promise<Result> {
  if (!(await owner())) return { ok: false, message: 'Only owners change the lines.' }
  const { data: me } = await supabase.from('expense_categories').select('name, link').eq('id', id).maybeSingle()
  if (!me) return { ok: false, message: 'That line is gone.' }
  if (me.link) return { ok: false, message: `${me.name} feeds the FLR, so it can be renamed but not removed.` }
  const { count } = await supabase.from('monthly_expenses').select('month', { count: 'exact', head: true }).eq('category_id', id)
  const { data: recs } = await supabase.from('records').select('meta').eq('category', 'cash_out')
  const used = Boolean(count) || ((recs ?? []) as any[]).some(r => String(r.meta?.expense ?? '').toLowerCase() === me.name.toLowerCase())
  const { error } = used
    ? await supabase.from('expense_categories').update({ active: false }).eq('id', id)
    : await supabase.from('expense_categories').delete().eq('id', id)
  if (error) return { ok: false, message: error.message }
  revalidatePath('/mgmt', 'layout')
  return { ok: true, message: used ? `${me.name} hidden. Months that used it keep their amounts.` : `${me.name} removed.` }
}
