import 'server-only'
import { NOT_STOCK, candidates, matchItem, matchSupplier, ymOf, type Context } from './stock-logic'
import { pastBills, usualItemFor } from './habits'
import { sheetContext } from './stock-sheet'
import { categories } from './expenses'
import { todayISO } from './records'

// The question a bill waiting in Telegram is stuck on, worked out the same way the bot
// asks them, so it can be answered on the Approvals page as well. Answers go through the
// same functions as the Telegram buttons (answerStockQuestion, answerStockCategory).

export type Choice = { value: string; label: string; top?: boolean; quick?: boolean }
export type DraftQuestion = {
  id: number
  kind: 'duplicate' | 'amount' | 'supplier' | 'item' | 'expense' | 'ready'
  ask: string
  choices: Choice[]
  // Item questions: what a new stock row would start as, and the sections to put it in.
  newItem?: { index: number; name: string; uom: string; price: number | null; section: string; sections: string[] }
}

export async function draftQuestions(drafts: { id: number; payload: any }[]): Promise<Map<number, DraftQuestion>> {
  const out = new Map<number, DraftQuestion>()
  if (!drafts.length) return out
  const months = [...new Set(drafts.map(d => ymOf(d.payload?.bill?.date || todayISO())))]
  const ctxs = new Map<string, Context>()
  await Promise.all(months.map(async m => { ctxs.set(m, await sheetContext(m)) }))
  const [cats, history] = await Promise.all([categories(), pastBills().catch(() => [])])

  for (const d of drafts) {
    const bill = d.payload?.bill
    if (!bill) continue
    const ctx = ctxs.get(ymOf(bill.date || todayISO()))!
    const id = d.id
    if (d.payload.amountAsk && !d.payload.amountOk) {
      const read = (bill.lines ?? []).map((l: any) => `${l.text}: ${l.qty ?? '?'} × RM${l.price ?? '?'} = RM${l.amount ?? '?'}`).join('; ')
      out.set(id, {
        id, kind: 'amount',
        ask: `Handwritten bill, waiting for ${d.payload.sender?.name || 'staff'} to check the numbers on the Scan page. The bot read: ${read}. Total RM${bill.total ?? '?'}. Check the photo: are these right?`,
        choices: [{ value: `smk:${id}`, label: 'Numbers are right, carry on' }],
      })
      continue
    }
    if (d.payload.dupOf && !d.payload.dupOk) {
      const t = d.payload.dupTwin
      const rmx = (n: unknown) => `RM ${(Number(n) || 0).toFixed(2)}`
      const earlier = t ? `${t.label}${t.sentBy ? `, sent by ${t.sentBy}` : ''}${t.at ? ` on ${new Date(t.at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}. ${String(t.state).toUpperCase()}.` : String(d.payload.dupOf).replace(/<[^>]+>/g, '')
      out.set(id, {
        id, kind: 'duplicate',
        ask: `POSSIBLE DUPLICATE. NEW (just sent): ${bill.supplier || 'name not readable'} · ${bill.date || 'no date'} · ${rmx(bill.total)} · ${bill.invoice ? `Inv ${bill.invoice}` : 'no inv no.'}, sent by ${d.payload.sender?.name || 'staff'}. ` +
          `EARLIER: ${earlier} Same date, same total, same items. Is it the same bill?`,
        choices: [{ value: `smd:${id}:d`, label: 'Same bill: throw away NEW' }, { value: `smd:${id}:r`, label: 'Different delivery: record NEW' }],
      })
      continue
    }
    // Back undoes this bill's last answer (see goBack in stock-pipeline).
    const back: Choice[] = d.payload.undo?.length ? [{ value: `smb:${id}`, label: '↩️ Back', quick: true }] : []
    const supplier = bill.supplier ? matchSupplier(ctx, bill.supplier) : null
    if (d.payload.nonFood) {
      const guess = d.payload.guess
      out.set(id, {
        id, kind: 'expense', ask: `Not food: ${(bill.lines ?? []).map((l: any) => l.text).join(', ')}. Which expense category? It then goes straight to the Management Report.`,
        choices: [
          ...cats.map((c, i) => ({ value: `sxc:${id}:${c.name}`, label: c.name, top: c.name === guess || i < 8 })),
          { value: `smb:${id}`, label: '↩️ Back: it has food on it', quick: true },
        ],
      })
      continue
    }
    if (!supplier) {
      out.set(id, {
        id, kind: 'supplier', ask: `Which Purchase column is "${bill.supplier || 'name not readable'}"? If it is not food or packaging, tap "Whole bill is not food".`,
        choices: [
          { value: `sms:${id}:x`, label: 'Whole bill is not food', quick: true },
          ...ctx.suppliers.filter(s => s.name !== 'OTHERS').map(s => ({ value: `sms:${id}:k${s.col}`, label: s.name, top: candidates(bill.supplier || '', ctx.suppliers.map(x => x.name), 5).includes(s.name) })),
          ...(bill.supplier && !String(bill.supplier).startsWith('No name') ? [{ value: `sms:${id}:n`, label: `➕ New supplier: ${bill.supplier}`, top: true }] : []),
          { value: `sms:${id}:o`, label: 'OTHERS column' },
          ...back,
        ],
      })
      continue
    }
    const reask: string[] = d.payload.reask ?? []
    const index = (bill.lines ?? []).findIndex((l: any) => !matchItem(ctx, l.text) && (reask.includes(l.text) || !usualItemFor(history, supplier, l.text)))
    if (index >= 0) {
      const line = bill.lines[index]
      // Best guesses first: what this supplier sells most, then names that share a word.
      const names = ctx.items.map(i => i.name)
      const sold = new Map<string, number>()
      for (const b of history) if (b.supplier === supplier) for (const l of b.lines) if (l.item !== NOT_STOCK) sold.set(l.item, (sold.get(l.item) ?? 0) + 1)
      const usual = [...sold].sort((a, b) => b[1] - a[1]).map(([n]) => n).filter(n => names.includes(n))
      const top = [...new Set([...candidates(line.text, names, 4), ...usual.slice(0, 6)])].slice(0, 8)
      out.set(id, {
        id, kind: 'item',
        ask: `Line ${index + 1} of ${bill.lines.length}: "${line.text}" (${line.qty ?? '?'} ${line.unit ?? ''} = RM${line.amount ?? '?'}). Which stock row?`,
        choices: [
          { value: `smi:${id}:${index}:x`, label: 'This line is Others (not COGS)', quick: true },
          { value: `smi:${id}:${index}:a`, label: 'Whole bill is not food (utilities, rent…)', quick: true },
          ...back,
          ...ctx.items.map(i => ({ value: `smi:${id}:${index}:r${i.row}`, label: i.name, top: top.includes(i.name) })),
        ],
        newItem: {
          index,
          name: String(line.text || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60),
          uom: String(line.unit || '').toUpperCase(),
          price: line.price ?? (line.amount != null && line.qty ? Math.round((line.amount / line.qty) * 100) / 100 : null),
          section: ctx.items.find(i => i.name === top[0])?.section ?? '',
          sections: [...new Set(ctx.items.map(i => i.section).filter(Boolean))],
        },
      })
      continue
    }
    const others = (bill.lines ?? []).filter((l: any) => matchItem(ctx, l.text) === NOT_STOCK)
    if (others.length && !d.payload.expense) {
      out.set(id, {
        id, kind: 'expense', ask: `Not food: ${others.map((l: any) => l.text).join(', ')}. Which expense category?`,
        choices: [
          ...cats.map((c, i) => ({ value: `sxc:${id}:${c.name}`, label: c.name, top: i < 8 })),
          { value: `smb:${id}`, label: '↩️ Back: a line is wrong', quick: true },
        ],
      })
      continue
    }
    out.set(id, { id, kind: 'ready', ask: 'All answered. Tap Send to make the Approve card.', choices: [{ value: `ready:${id}`, label: 'Send for approval' }] })
  }
  return out
}
