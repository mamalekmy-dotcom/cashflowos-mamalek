'use server'

import { revalidatePath } from 'next/cache'
import { requireTab } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { editMessageReplyMarkup, sendWithButtons } from '@/lib/telegram'
import { answerNewItem, answerStockCategory, answerStockQuestion, resumeDraft } from '@/lib/stock-pipeline'

// Answers a bill's question from the Approvals page, through the same functions as the
// Telegram buttons. Owners only. The bot then asks the next question or sends the
// Approve card, here and in Telegram.
export async function answerDraft(value: string, item?: { name: string; section: string; uom: string; price: number; volume: string }): Promise<{ ok: boolean; message: string }> {
  const user = await requireTab('/approvals') // bill questions: owners and managers
  // The Telegram message holding this question: its buttons go, and a reply says it was
  // answered here, so the chat never shows a question that's already done.
  const id = Number(value.split(':')[1] ?? value.slice(6))
  const { data: row } = await supabase.from('agent_actions').select('notify_chat_id, notify_message_id').eq('id', id).maybeSingle()
  try {
    let message: string
    if (/^smn:\d+:\d+$/.test(value) && item) {
      const [, , index] = value.split(':')
      message = (await answerNewItem(id, Number(index), { ...item, volume: item.volume.trim() || 1 })).toast
    } else if (/^sm[sid]:\d+:/.test(value) || /^sm[kb]:\d+$/.test(value)) {
      const res = await answerStockQuestion(value)
      message = res.notStock ? 'Marked as not a stock purchase.' : res.toast
    } else if (/^sxc:\d+:/.test(value)) {
      const [, id, ...name] = value.split(':')
      message = (await answerStockCategory(Number(id), name.join(':'))).toast
    } else if (/^ready:\d+$/.test(value)) {
      message = await resumeDraft(Number(value.slice(6)))
    } else {
      return { ok: false, message: 'Unknown answer.' }
    }
    if (row?.notify_chat_id && row?.notify_message_id) {
      await editMessageReplyMarkup(row.notify_chat_id, row.notify_message_id)
      await sendWithButtons(row.notify_chat_id, `✅ Answered in the app by ${(user as any)?.name ?? 'owner'}: ${message.replace(/</g, '&lt;')}`, [], row.notify_message_id)
    }
    revalidatePath('/approvals')
    return { ok: true, message }
  } catch (e: any) {
    return { ok: false, message: `The stock sheet was busy, nothing was saved. Try again. (${e?.message || e})` }
  }
}
