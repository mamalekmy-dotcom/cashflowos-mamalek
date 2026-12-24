'use server'

// 🔒 Don't edit — this keeps your robot safe.
// The IN-APP front door for Approve / Reject. It exists so the client button leaf
// (ApproveButtons.tsx) can decide an action WITHOUT importing lib/actions.ts — that
// module sits behind `import 'server-only'` and can never cross into the browser.
// This thin 'use server' wrapper runs the SAME claim-check (CAS) as the Telegram
// path, so both front doors share one once-only guarantee. It also strips the
// Telegram buttons (via the stored notify ids) so a proposal decided here can't
// still be tapped in the chat.

import { revalidatePath } from 'next/cache'
import { claim, executeClaimed, summarizeResult } from '@/lib/actions'
import { editMessageReplyMarkup, editMessageText, sendMessage } from '@/lib/telegram'
import { logRun } from '@/lib/runs'
import { getCurrentUser } from '@/lib/auth'
import { accessLevel } from '@/lib/access'
import { supabase } from '@/lib/supabase'

// In-app decisions: owners decide anything; managers (Escor-style) decide bills only
// (stock-* actions). Re-checked here rather than trusting the page. Stamp the decider's
// Telegram id when we know it, so the history shows who it was.
async function approverId(id: number): Promise<number | null> {
  const user = await getCurrentUser()
  if (!user) throw new Error('Please log in again.')
  if (user.role !== 'owner') {
    const { data } = await supabase.from('agent_actions').select('agent_key').eq('id', id).maybeSingle()
    if (accessLevel(user, '/approvals') !== 'edit' || !String(data?.agent_key ?? '').startsWith('stock')) throw new Error('Only owners can decide this one.')
  }
  return user.telegram_id ?? (process.env.OWNER_CHAT_ID ? Number(process.env.OWNER_CHAT_ID) : null)
}
// The Telegram card itself says what happened (its buttons go), so the chat never shows
// an Approve card that was already decided in the app.
async function markCard(row: any, stamp: string) {
  if (!row.notify_chat_id || !row.notify_message_id) return
  const who = (await getCurrentUser())?.name ?? 'owner'
  const at = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const line = `${stamp} in the app by ${who} · ${at}`
  if (typeof row.payload?.text === 'string') await editMessageText(row.notify_chat_id, row.notify_message_id, `${row.payload.text}

<b>${line}</b>`)
  else await editMessageReplyMarkup(row.notify_chat_id, row.notify_message_id)
}
// Strip the HTML tags summarizeResult() uses for Telegram, for a plain in-app toast.
const plain = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&')

type Result = { ok: boolean; message: string }
const BUSY: Result = { ok: false, message: 'The stock sheet was busy, nothing was saved. Try again.' }
const refresh = () => { revalidatePath('/approvals'); revalidatePath('/') }

// A line's real count ("how many packets?"), then the bill carries on by itself.
export async function answerCountAction(id: number, index: number, qty: number | 'keep'): Promise<Result> {
  const by = await approverId(id)
  const { answerCount } = await import('@/lib/stock-pipeline')
  const r = await answerCount(id, index, qty, by).catch(e => { console.error('[CFO] count answer failed:', e); return BUSY })
  refresh()
  return r
}

// The numbers on a waiting bill, corrected against its photo.
export async function correctAction(id: number, edit: { date: string; total: number; lines: { qty: number | null; price: number | null; amount: number | null }[] }): Promise<Result> {
  const by = await approverId(id)
  const { correctCard } = await import('@/lib/stock-pipeline')
  const r = await correctCard(id, edit, by).catch(e => { console.error('[CFO] bill correction failed:', e); return BUSY })
  if (r.ok) refresh()
  return r
}

// Take a recorded bill back out: stock sheet, COGS, Management Report and any price it changed.
export async function undoAction(id: number): Promise<Result> {
  await approverId(id)
  const { data: row } = await supabase.from('agent_actions').select('payload').eq('id', id).eq('agent_key', 'stock-receipt').maybeSingle()
  if (!row) return { ok: false, message: 'Not found.' }
  const { lockedReason } = await import('@/lib/bill-safety')
  const locked = row.payload?.date ? await lockedReason(String(row.payload.date).slice(0, 7)) : null
  if (locked) return { ok: false, message: `${locked}. Not changed.` }
  const { undoBill } = await import('@/lib/stock-pipeline')
  const message = await undoBill(id).catch(e => { console.error('[CFO] undo failed:', e); return BUSY.message })
  refresh()
  return { ok: message.startsWith('↩️'), message }
}

export async function approveAction(id: number, keepPrice = false): Promise<Result> {
  const by = await approverId(id)
  const { openAsk } = await import('@/lib/stock-pipeline')
  const ask = await openAsk(id)
  if (ask) return { ok: false, message: `Answer this first: ${ask}` }
  if (keepPrice) {
    const { data: row } = await supabase.from('agent_actions').select('payload').eq('id', id).eq('agent_key', 'stock-receipt').eq('status', 'proposed').maybeSingle()
    if (row) await supabase.from('agent_actions').update({ payload: { ...row.payload, keepPrice: true } }).eq('id', id).eq('status', 'proposed')
  }
  const claimed = await claim(id, by, 'executing')
  if (!claimed) {
    revalidatePath('/approvals')
    return { ok: false, message: 'Already handled — nothing changed.' }
  }
  // Keep the Telegram message in sync: strip its buttons + note the app decision.
  if (claimed.notify_chat_id && claimed.notify_message_id) {
    await markCard(claimed, '✅ APPROVED')
  }
  const outcome = await executeClaimed(claimed)
  if (claimed.notify_chat_id) {
    await sendMessage(
      claimed.notify_chat_id,
      outcome.ok ? summarizeResult(outcome.result) : `⚠️ Approved but the action failed: ${outcome.error}`,
    )
  }
  revalidatePath('/approvals')
  revalidatePath('/')
  return outcome.ok
    ? { ok: true, message: plain(summarizeResult(outcome.result)) }
    : { ok: false, message: `Approved, but the action failed: ${outcome.error}. It's logged in Activity.` }
}

// The whole bill is not food: file it to one Management Report line, nothing in COGS.
export async function fileAsExpense(id: number, category: string): Promise<{ ok: boolean; message: string }> {
  const by = await approverId(id)
  const { categories } = await import('@/lib/expenses')
  const line = (await categories()).find(c => c.name === category)
  if (!line) return { ok: false, message: 'That category has gone. Refresh the page.' }
  const { setBillCategory } = await import('@/lib/stock-pipeline')
  const message = plain(await setBillCategory(id, line.name, by))
  revalidatePath('/approvals')
  revalidatePath('/')
  return { ok: /^(📂|✏️)/.test(message), message }
}

export async function rejectAction(id: number): Promise<{ ok: boolean; message: string }> {
  const decidedBy = await approverId(id)
  const claimed = await claim(id, decidedBy, 'rejected')
  if (!claimed) {
    revalidatePath('/approvals')
    return { ok: false, message: 'Already handled — nothing changed.' }
  }
  if (claimed.notify_chat_id && claimed.notify_message_id) {
    await markCard(claimed, '❌ REJECTED, nothing recorded,')
  }
  await logRun(claimed.agent_key, 'rejected', { action_id: id, by: decidedBy ?? 'app' })
  revalidatePath('/approvals')
  return { ok: true, message: 'Rejected — nothing was done.' }
}
