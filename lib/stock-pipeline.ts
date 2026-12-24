import 'server-only'
import { randomUUID } from 'crypto'
import { supabase } from './supabase'
import { sendMessage, sendWithButtons, editMessageText, getFilePath, downloadFileBytes, type InlineKeyboard } from './telegram'
import { propose, proposeAndNotify, approveRow, claim, markExecuted, runAutopilot, executeClaimed, attachNotify, type ActionRow } from './actions'
import { todayISO, rm } from './records'
import {
  NOT_STOCK, normal, readBill, billProblems, matchSupplier, matchItem, candidates, guessNames, billKey, ymOf, spikesIn, tooLow, toUsualUnit, toPackets, perUnit, countAsks, askText, unitWord, type CountAsk,
  type Bill, type Context, type Spike,
} from './stock-logic'
import { sheetContext, addAlias, addItemRow, addSupplierColumn, setPrice, writeReceipt, removeReceipt, stockConfigured } from './stock-sheet'
import { lockedReason } from './bill-safety'
import { categories, categoryKeyboard, habitFor, rememberHabit } from './expenses'
import { alertIfAiDown } from './notify'
import { billToDrive, dropFromDrive } from './invoice-drive'
import { fixInvoice, normalTop, pastBills, usualItemFor } from './habits'
import { cleanBillPhoto } from './clean-image'
import { sortBill, totalFits } from './bill-sort'
import { sendFiles } from './telegram-media'

// Supplier bill to stock sheet, from Telegram or the app's Scan page. Nothing reaches
// the sheet until an owner taps Approve.

type Sender = { chatId: number; approvalChat: number; name: string; fromId: unknown }
// A Telegram bill carries its fileId and message; a Scan bill its file in the vault bucket.
// `expense` is the Management Report category for the bill's Others lines, once picked.
// `dupOf` is the look-alike bill the owner is asked about; `dupOk` once they say it's a real second bill.
// `amountAsk`: a handwritten bill waiting for whoever scanned it to check the numbers;
// `amountOk` once checked, `amountEdited` + `amountWas` when they typed different ones.
type Draft = {
  bill: Bill; fileId?: string; storagePath?: string; scanDocId?: number; mime: string; sender: Sender; msg?: any; expense?: string; dupOf?: string; dupTwin?: Twin; dupOk?: boolean; driveId?: string; driveLink?: string; autoAdded?: boolean
  amountAsk?: boolean; amountOk?: boolean; amountEdited?: boolean; amountWas?: number | null; amountBy?: string
  // Back: each answer's saved matches and what they replaced, newest last. `reask` lines
  // are asked again even when an earlier bill would match them.
  undo?: { kind: 'item' | 'supplier'; text: string; prev: string }[][]; reask?: string[]
  // `nonFood`: the whole bill is an expense, so it skips the stock sheet and goes to the
  // Management Report. False once an owner says it has food on it. `guess`: the likely line.
  // `tapped`: an owner picked the expense line for this bill.
  nonFood?: boolean; guess?: string | null; tapped?: boolean
}

// The earlier bill a new one matches, with where its photo is, so staff and owners can
// see both side by side.
export type Twin = {
  label: string; sentBy: string; at: string; state: string; date?: string | null; items?: number
  storagePath?: string; fileId?: string; driveLink?: string; mime?: string; scanDocId?: number
}
// What happened to a bill, for whoever sent it: green recorded, amber waiting or check,
// red duplicate or error.
export type ScanState = 'recorded' | 'waiting' | 'check' | 'confirm' | 'duplicate' | 'error'
export type Outcome = { state: ScanState; text: string; twin?: Twin }
const out = (state: ScanState, text: string, twin?: Twin): Outcome => ({ state, text, twin })
const whenKL = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const twinText = (t: Twin) => `${esc(t.label)}${t.sentBy ? `, sent by ${esc(t.sentBy)}` : ''}${t.at ? ` at ${whenKL(t.at)}` : ''}, ${t.state}`

const OTHERS = 'OTHERS'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const shown = (iso: string) => iso.split('-').reverse().join('/')

export function pickFile(msg: any): { fileId: string; mime: string } | null {
  if (msg.photo?.length) return { fileId: msg.photo[msg.photo.length - 1].file_id, mime: 'image/jpeg' }
  if (msg.document) return { fileId: msg.document.file_id, mime: (msg.document.mime_type || '').toLowerCase() }
  return null
}

async function fileBase64(fileId: string): Promise<string | null> {
  const info = await getFilePath(fileId)
  if (!info) return null
  const bytes = await downloadFileBytes(info.file_path)
  return bytes ? bytes.toString('base64') : null
}

// Returns false when this isn't a supplier bill, so the caller can use the normal Vault path.
export async function runStockPipeline(msg: any, sender: Sender): Promise<boolean> {
  const file = pickFile(msg)
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!file || !apiKey) return false
  const raw = await fileBase64(file.fileId)
  if (!raw) return false
  // Cleaned to a black-and-white scan first (as the app does on the phone); that copy is
  // what's read, kept and saved to Drive.
  const cleaned = await cleanBillPhoto(Buffer.from(raw, 'base64'), file.mime)
  const base64 = cleaned.bytes.toString('base64')
  let storagePath: string | undefined
  if (cleaned.mime !== file.mime || cleaned.bytes.length !== Buffer.byteLength(raw, 'base64')) {
    const path = `scans/tg-${randomUUID()}`
    const { error } = await supabase.storage.from('vault').upload(path, cleaned.bytes, { contentType: cleaned.mime })
    if (!error) storagePath = path
  }
  const bill = await readBill(base64, cleaned.mime, apiKey).catch(async e => {
    console.error('[CFO] bill read failed:', e)
    await alertIfAiDown(e)
    return null
  })
  if (!bill || bill.type === 'other') return false
  if (bill.type === 'statement') {
    await sendMessage(sender.chatId, `📄 That's a statement of account from ${esc(bill.supplier)}, not a bill, so I recorded nothing.`)
    return true
  }
  await advance({ bill, fileId: file.fileId, storagePath, mime: storagePath ? cleaned.mime : file.mime, sender, msg: { message_id: msg.message_id, chat: msg.chat, from: msg.from, photo: msg.photo, document: msg.document } })
  return true
}

// A bill uploaded on the app's Scan page. The owner gets the same questions and Approve
// card on Telegram as for a photo sent to the bot. Returns what the staff member sees.
export async function runScanPipeline(args: {
  bill: Bill; mime: string; storagePath: string; scanDocId: number; staffName: string
}): Promise<Outcome> {
  const owner = Number(process.env.OWNER_CHAT_ID?.trim())
  if (!owner) return out('waiting', 'Saved. An owner will check it in Doc Center.')
  const sender: Sender = { chatId: owner, approvalChat: owner, name: args.staffName, fromId: null }
  return advance({ bill: args.bill, storagePath: args.storagePath, scanDocId: args.scanDocId, mime: args.mime, sender })
}

// Reads a scanned file as a supplier bill. Null when it can't be read or isn't one.
export async function readScannedBill(base64: string, mime: string): Promise<Bill | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!apiKey || !stockConfigured()) return null
  const bill = await readBill(base64, mime, apiKey).catch(async e => {
    console.error('[CFO] scan bill read failed:', e)
    await alertIfAiDown(e)
    return null
  })
  return bill?.type === 'bill' ? bill : null
}

// Works through what's still unknown, one question at a time, then sends the Approve card.
// Returns a short status for whoever sent the bill.
async function advance(draft: Draft, draftId?: number): Promise<Outcome> {
  const { bill, sender } = draft
  const today = todayISO()
  const ctx = await sheetContext(ymOf(bill.date || today), bill.date || undefined)

  // A handwritten cash bill often has no readable shop name. Ask anyway, and remember the
  // answer against the first item, so the next "Baby Ice" bill with no name goes to ICE.
  if (!bill.supplier && bill.lines[0]?.text) bill.supplier = `No name: ${bill.lines[0].text}`
  // With no items either, there is nothing to remember a match against.
  if (!bill.supplier) {
    if (draftId) await closeDraft(draftId)
    await sendMessage(sender.chatId, `📷 I can't read the supplier name on that bill (${esc(bill.invoice || 'no invoice no.')}). Nothing was recorded. Please resend the whole bill.`)
    return out('error', "Couldn't read the shop name. Nothing was recorded. Take the photo again, showing the whole bill.")
  }

  // A bill dated in a locked month (November 2026 keyed by hand, or a closed count) would
  // double up or change a finished COGS. Refuse it before anything is saved.
  const locked = bill.date ? await lockedReason(ymOf(bill.date)) : null
  if (locked) {
    if (draftId) await closeDraft(draftId)
    await dropFromDrive(draft.driveId)
    await sendMessage(sender.chatId, `🔒 ${esc(bill.supplier)} ${esc(bill.invoice || '')} is dated ${shown(bill.date)}. ${locked}, so I recorded nothing. Give the paper bill to Eric.`)
    return out('error', `Not recorded: ${locked}. Give the paper bill to Eric.`)
  }

  // What past bills taught us: put a one-character misread of this supplier's usual
  // invoice prefix right (SG25-151219 → SG26-151219) before checking for duplicates.
  const history = await pastBills().catch(e => { console.error('[CFO] bill history failed:', e); return [] })
  const knownSupplier = matchSupplier(ctx, bill.supplier)
  if (knownSupplier && bill.invoice) {
    const fixed = fixInvoice(history, knownSupplier, bill.invoice)
    if (fixed) { console.log(`[CFO] invoice ${bill.invoice} read as ${fixed} (${knownSupplier}'s usual prefix)`); bill.invoice = fixed }
  }

  // Same invoice number as a bill already recorded, waiting for Approve, or waiting on a
  // question: it's the same bill sent twice, even if the supplier name was read differently.
  const twin = await sameInvoice(bill, ctx, draftId)
  if (twin) {
    if (draftId) await closeDraft(draftId)
    await dropFromDrive(draft.driveId)
    await sendMessage(sender.chatId, `📁 Duplicate: invoice no. ${esc(bill.invoice)} was already sent (${twinText(twin)}). I didn't add it twice.`)
    return out('duplicate', `Duplicate: invoice ${bill.invoice} was already sent${twin.sentBy ? ` by ${twin.sentBy}` : ''}. Nothing was added twice.`, twin)
  }

  // A bill read with no items or no total would record an empty line and then block the
  // real read of the same invoice as "already done". Ask for a clearer copy instead.
  if (!bill.lines.length || !(Number(bill.total) > 0)) {
    if (draftId) await closeDraft(draftId)
    await sendMessage(sender.chatId, `📷 I read ${esc(bill.supplier)} ${esc(bill.invoice || '')} but not its ${bill.lines.length ? 'total' : 'items'}. Nothing was recorded. Please send a clearer photo of the whole bill.`)
    return out('error', "Couldn't read the items or total. Nothing was recorded. Take the photo again, showing the whole bill.")
  }

  // Handwritten numbers are the easiest to misread (2 × 28.05 for 2 × 28). A bill from the
  // Scan page waits for whoever scanned it to check them against the paper. A Telegram
  // photo goes to the owner's Approve card with a warning instead (see problems below).
  if (bill.handwritten && draft.scanDocId && !draft.amountOk) {
    draft.amountAsk = true
    const id = draftId ?? (await saveDraft(draft))
    if (id && draftId) await supabase.from('agent_actions').update({ payload: draft }).eq('id', id).eq('status', 'proposed')
    if (!id) return out('error', 'Could not hold this bill for checking. Send it again.')
    return out('confirm', `Handwritten bill: please check the numbers. The bot read ${readOut(bill)}. Check it in the list below: tap Correct, or change the numbers.`)
  }

  // Into Drive as soon as it's read (STOCK COUNT › Suppliers Invoices <year> › supplier › month).
  if (!draft.driveId) {
    const base64 = await draftBase64(draft)
    const saved = base64 ? await billToDrive({
      base64, mime: draft.mime, date: bill.date, supplier: matchSupplier(ctx, bill.supplier) ?? '', printed: bill.supplier,
      invoice: bill.invoice, total: bill.total,
    }) : null
    if (saved) {
      draft.driveId = saved.fileId
      draft.driveLink = saved.link
      if (draftId) await supabase.from('agent_actions').update({ payload: draft }).eq('id', draftId).eq('status', 'proposed')
    }
  }

  // A bill with the same date, amount and items (any shop name, since handwriting is read
  // differently) may be the same bill sent twice, or a real second delivery. With an
  // invoice no., only when the other bill's number is missing or one character off
  // (SG25-151219 read for SG26-151219). Ask, never decide alone.
  if (!draft.dupOk) {
    const twin = await lookalike(bill, ctx, draftId)
    if (twin) {
      draft.dupOf = twinText(twin)
      draft.dupTwin = twin
      const id = draftId ?? (await saveDraft(draft))
      if (id) {
        if (draftId) await supabase.from('agent_actions').update({ payload: draft }).eq('id', id).eq('status', 'proposed')
        await askDuplicate(id, draft, twin)
      }
      return out('check', `Looks like a bill already sent${twin.sentBy ? ` by ${twin.sentBy}` : ''}. Finance bot will check. Don't send it again.`, twin)
    }
  }

  // Not food cost? Then no supplier column or stock row questions (Eric, 25 Dec 2026).
  if (draft.nonFood === undefined) {
    const sorted = await sortFor(bill.supplier, bill.lines, bill.total, ctx)
    if (sorted) {
      draft.nonFood = sorted.nonFood
      if (sorted.nonFood) { draft.guess = sorted.guess; draft.expense ??= sorted.expense }
    }
  } else if (draft.nonFood && !draft.expense && draft.guess === undefined) {
    // An owner said it isn't food; which line is still open.
    const sorted = await sortFor(bill.supplier, bill.lines, bill.total, ctx)
    draft.guess = sorted?.guess ?? null
    draft.expense = sorted?.expense
  }
  if (draft.nonFood) return fileExpenseBill(draft, ctx, today, draftId)

  const supplier = matchSupplier(ctx, bill.supplier)
  // A clearly new supplier (a real printed name sharing no word with any column) gets its
  // own Purchase column automatically. A name close to an existing one still asks.
  if (!supplier && !draft.autoAdded && isNewSupplier(bill.supplier, ctx)) {
    const added = await addNewSupplier(bill.date || today, bill.supplier, draft).catch(e => { console.error('[CFO] auto-add supplier failed:', e); return false })
    if (added) return advance({ ...draft, autoAdded: true }, draftId)
  }
  if (!supplier) {
    const id = draftId ?? (await saveDraft(draft))
    if (id) await askSupplier(id, draft, ctx)
    return out('waiting', 'Read OK. Waiting for the owner to check the supplier.')
  }

  // A row the sheet counts one whole thing at a time (1 TONG, 1 BTL) takes that unit, so a
  // gas bill that only says "14kg" reads 1 TONG. Packs (1000 PCS a carton) and rows by
  // weight or volume keep the bill's unit.
  const converted = bill.lines.map(l => {
    // A line the sheet doesn't know by name: what this supplier always sells, when one clearly fits.
    const item = matchItem(ctx, l.text) ?? (draft.reask?.includes(l.text) ? null : usualItemFor(history, supplier, l.text)) ?? ''
    const row = ctx.items.find(i => i.name === item)
    const uom = String(row?.uom ?? '').toUpperCase()
    const whole = row && Number(row.volume) === 1 && uom && !/^(G|GM|KG|ML|L)$/.test(uom)
    return { ...l, item, unit: whole ? uom : l.unit }
  }).map(l => toPackets(l, ctx)).map(l => toUsualUnit(l, ctx.log, bill.date || today))
  const lines = converted.map(x => x.line)
  const missing = lines.findIndex(l => !l.item)
  if (missing >= 0) {
    const id = draftId ?? (await saveDraft(draft))
    if (id) await askItem(id, draft, ctx, missing)
    return out('waiting', 'Read OK. Waiting for the owner to match the items.')
  }

  // Lines that aren't stock go to the Management Report, so they need a category first.
  const others = lines.filter(l => l.item === NOT_STOCK)
  // Others lines from a supplier seen before go to the same report line, no question.
  if (others.length && !draft.expense) {
    const sorted = await sortFor(bill.supplier, others, null, ctx)
    draft.guess = sorted?.guess ?? null
    draft.expense = sorted?.expense
  }
  if (others.length && !draft.expense) {
    const id = draftId ?? (await saveDraft(draft))
    if (id) await askExpense(id, draft, others)
    return out('waiting', 'Read OK. Waiting for the owner to pick the expense category.')
  }

  if (draftId) await closeDraft(draftId)
  // A real second bill the owner confirmed gets its own key, so the sheet doesn't refuse it.
  const key = draft.dupOk ? `${billKey(supplier, bill)}-2nd-${randomUUID().slice(0, 6)}` : billKey(supplier, bill)
  if (!draft.dupOk && (ctx.log.some(l => l.key === key) || (await isPending(key)))) {
    await dropFromDrive(draft.driveId)
    await sendMessage(sender.chatId, `📁 Already done: ${esc(supplier)} ${esc(bill.invoice)}. I didn't add it twice.`)
    return out('duplicate', `Duplicate: ${supplier} ${rm(bill.total ?? 0)} on this date is already recorded. Nothing was added twice.`)
  }

  const { spikes, asks, problems, bigJump } = review(bill, lines, ctx, { checked: draft.amountOk })
  if (bill.handwritten && !draft.amountOk) problems.push('handwritten bill: check the numbers against the photo')
  if (draft.amountEdited) problems.push(`numbers typed by ${draft.amountBy || sender.name}; the bot had read ${rm(draft.amountWas ?? 0)}`)
  const text = card(supplier, bill, lines, spikes, problems, ctx, draft, asks)
  const sheetPrices = asks.length ? {} : offSheetPrice(lines, ctx)
  const payload = {
    key, text, date: bill.date, supplier, printed: bill.supplier, invoice: bill.invoice, total: bill.total, lines, spikes, tax: bill.tax ?? null,
    fileId: draft.fileId, storagePath: draft.storagePath, scanDocId: draft.scanDocId, mime: draft.mime, sentBy: sender.name,
    sheetPrices, expense: draft.expense, driveId: draft.driveId, driveLink: draft.driveLink,
    asks, checks: problems, bigJump: bigJump.map(s => s.item), pricesShown: true,
  }

  // A clean bill goes straight in, like Escor: known supplier, every item matched (both
  // checked above), not a duplicate (above), adds up, and no price more than 50% up (Eric, 25 Dec 2026).
  // It is listed on Approvals and in the next 9am brief with Undo. A price rise the owner
  // should know about is told at once. Anything else asks.
  if (!problems.length && !bigJump.length && !asks.length) {
    const done = await runAutopilot('stock-receipt', { ...payload, auto: true, idempotencyKey: `stock:${key}:auto` })
    if (done && done.result?.kind === 'stock_receipt') {
      await tellPrices(done.row.id, payload, ctx)
      await sendMessage(sender.chatId, `✅ Recorded: ${esc(supplier)} ${rm(bill.total ?? 0)}, ${lines.length} item${lines.length > 1 ? 's' : ''}. It's in tomorrow's 9am brief with Undo.`)
      return out('recorded', `Recorded: ${supplier} ${rm(bill.total ?? 0)}, ${lines.length} item${lines.length > 1 ? 's' : ''}. All checks passed.`)
    }
    if (done?.result?.kind === 'stock_duplicate') {
      await dropFromDrive(draft.driveId)
      await sendMessage(sender.chatId, `📁 Already done: ${esc(supplier)} ${esc(bill.invoice)}. I didn't add it twice.`)
      return out('duplicate', `Duplicate: ${supplier} ${rm(bill.total ?? 0)} is already recorded. Nothing was added twice.`)
    }
    // The sheet refused it (a missing day row or item): fall back to the owner.
  }

  const row = await proposeAndNotify({
    agentKey: 'stock-receipt',
    idempotencyKey: `stock:${key}:${randomUUID()}`,
    payload,
    chatId: sender.approvalChat,
    text,
    expiresInH: BILL_OPEN_H,
    extraRows: id => cardExtras(id, sheetPrices),
    buttons: asks.length ? id => askRows(id, asks[0]) : undefined,
  })
  if (row && sender.approvalChat !== sender.chatId) {
    await sendMessage(sender.chatId, `📨 Got it: ${esc(supplier)} ${rm(bill.total ?? 0)}. Sent to the owner to approve.`)
  }
  return row ? out('waiting', `Read OK: ${supplier} ${rm(bill.total ?? 0)}. Waiting for the owner to approve.`) : out('error', 'Could not send this to the owner. Please try again.')
}

// What still needs a person on a food bill: price rises, lines whose count can't be
// trusted (asked one by one), and anything else to check against the photo. `checked`: an
// owner or whoever scanned it has checked the numbers. `keep`: items an owner said are right.
type Line = Bill['lines'][number] & { item: string }
function review(bill: Bill, lines: Line[], ctx: Context, o: { checked?: boolean; keep?: string[] } = {}) {
  const keep = o.keep ?? []
  const spikes = spikesIn(lines, ctx.log, bill.date)
  const asks = countAsks(lines, ctx, bill.date, bill.total, keep)
  const asked = new Set(asks.map(a => a.item))
  const unclear = new Set(asks.filter(a => a.kind === 'missing').map(a => `unclear line: ${lines[a.index].text || 'no description'}`))
  const problems = billProblems({ ...bill, lines }, todayISO()).filter(p => !unclear.has(p))
  if (!o.checked) problems.push(...tooLow(lines.filter(l => !asked.has(l.item) && !keep.includes(l.item)), ctx, bill.date))
  // A price inside the item's own normal range (its top price over 90 days, +5%) is normal
  // even when it's above last month's: vegetables swing.
  const above = (pct: number) => spikes.filter(s => {
    if (s.percent <= pct || asked.has(s.item) || keep.includes(s.item)) return false
    const top = normalTop(ctx.log, s.item, s.unit, bill.date)
    return !(top && s.price <= top * (1 + PRICE_NEWS_PCT / 100))
  })
  return { spikes, asks, problems, bigJump: above(AUTO_PRICE_JUMP_PCT), news: above(PRICE_NEWS_PCT) }
}

const cardExtras = (id: number, prices: Record<string, number>): InlineKeyboard =>
  [...sheetPriceRow(id, prices), [{ text: '🧾 Whole bill is not food', callback_data: `exc:${id}` }]]
const shortQty = (n: number) => String(Math.round(n * 1000) / 1000)
// The one question's answers. Approve is left out on purpose: it would record the wrong count.
function askRows(id: number, a: CountAsk): InlineKeyboard {
  const rows: InlineKeyboard = a.guesses.map(g => [{ text: `${shortQty(g.qty)} ${unitWord(a.unit)} (${g.note})`.slice(0, 60), callback_data: `sqn:${id}:${a.index}:${shortQty(g.qty)}` }])
  if (a.kind === 'jump') rows.push([{ text: `${shortQty(a.qty ?? 0)} ${unitWord(a.unit)} is right, the price went up`.slice(0, 60), callback_data: `sqn:${id}:${a.index}:k` }])
  rows.push([{ text: '🧾 Not food', callback_data: `exc:${id}` }, { text: '❌ Reject', callback_data: `rej:${id}` }])
  return rows
}

// A bill that recorded itself with a noticeably higher price: say so once, with Undo.
async function tellPrices(id: number, p: any, ctx: Context): Promise<void> {
  const owner = process.env.OWNER_CHAT_ID?.trim()
  const { news } = review({ ...p, type: 'bill', supplier: p.printed } as Bill, p.lines, ctx, { checked: true })
  if (!owner || !news.length) return
  await sendWithButtons(owner, [
    `🔺 <b>Price up</b>, ${esc(p.printed || p.supplier)} ${rm(Number(p.total) || 0)}, already recorded:`,
    ...news.map(s => `• ${esc(s.item)}: ${s.base.toFixed(2)} → <b>${s.price.toFixed(2)}</b>${s.unit ? ` per ${esc(s.unit)}` : ''} (+${s.percent}%)`),
    'The stock sheet has the new price. Nothing to do unless it looks wrong.',
  ].join('\n'), [[{ text: '↩️ Undo this bill', callback_data: `sun:${id}` }]])
}

// Is a waiting card still on a question? It can't be approved until that is answered.
export async function openAsk(id: number): Promise<string | null> {
  const { data } = await supabase.from('agent_actions').select('payload').eq('id', id).eq('agent_key', 'stock-receipt').eq('status', 'proposed').maybeSingle()
  const a = data?.payload?.asks?.[0] as CountAsk | undefined
  return a && !data?.payload?.expenseOnly ? askText(a) : null
}

type CardAnswer = { ok: boolean; message: string }
// "How many packets is it?" answered: the amount stays as billed, the price follows.
// Then the next question, a last look, or straight in.
export async function answerCount(id: number, index: number, qty: number | 'keep', approverId: number | null): Promise<CardAnswer> {
  const row = await loadReceipt(id)
  const a = (row?.payload?.asks as CountAsk[] | undefined)?.[0]
  if (!row || row.status !== 'proposed' || !a) return { ok: false, message: 'Already handled.' }
  if (a.index !== index) return { ok: false, message: 'That was already answered. Refresh to see the next question.' }
  const p = row.payload
  if (qty === 'keep' && a.kind !== 'jump') return { ok: false, message: 'Type how many it is.' }
  if (qty !== 'keep' && !(qty > 0 && qty < 1_000_000)) return { ok: false, message: 'Type a number above 0.' }
  const lines = (p.lines as Line[]).map((l, i) => (i !== index || qty === 'keep' ? l
    : { ...l, qty, unit: a.unit, amount: a.amount, price: Math.round((a.amount / qty) * 10000) / 10000 }))
  // Remembered only when the price per packet makes sense.
  if (a.kind === 'pieces' && qty !== 'keep' && a.qty && a.usual && a.amount / qty >= a.usual * 0.5 && a.amount / qty <= a.usual * 2) {
    const per = a.qty / qty
    if (per > 1 && Number.isInteger(per)) await addAlias('each', a.item, String(per)).catch(e => console.error('[CFO] pack size not saved:', e))
  }
  // A typed count is still checked: 1,000 for 100 leaves a price far under the usual one.
  const each = qty === 'keep' ? 0 : a.amount / qty
  const odd = a.kind !== 'jump' && each > 0 && a.usual && (each < a.usual * 0.5 || each > a.usual * 2)
    ? [`${a.item}: ${shortQty(qty as number)} ${a.unit} makes RM ${each.toFixed(2)} each, usually RM ${a.usual.toFixed(2)}. Check the count`.replace('  ', ' ')] : []
  return settle(row, { ...p, lines, keep: qty === 'keep' ? [...(p.keep ?? []), a.item] : p.keep }, approverId, false, odd)
}

// An owner corrected the numbers on a waiting bill. It records once they add up.
export async function correctCard(id: number, edit: { date: string; total: number; lines: AmountLine[] }, approverId: number | null): Promise<CardAnswer> {
  const row = await loadReceipt(id)
  if (!row || row.status !== 'proposed') return { ok: false, message: 'Already handled.' }
  const p = row.payload
  const total = cleanNum(edit.total)
  if (!total) return { ok: false, message: 'Type the bill total.' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(edit.date) || edit.date > todayISO()) return { ok: false, message: 'Pick the date on the bill, not after today.' }
  if (edit.lines.length !== (p.lines ?? []).length) return { ok: false, message: 'The bill changed. Refresh the page and try again.' }
  const lines = (p.lines as Line[]).map((l, i) => {
    const e = edit.lines[i]
    // Four decimals on a price: RM 1.0556 a packet is real.
    const price = Number.isFinite(Number(e.price)) && Number(e.price) > 0 ? Math.round(Number(e.price) * 10000) / 10000 : null
    return { ...l, qty: cleanNum(e.qty), price, amount: cleanNum(e.amount) }
  })
  const next = { ...p, lines, total, date: edit.date }
  if (!p.expenseOnly) {
    const wrong = billProblems({ ...next, type: 'bill', supplier: p.printed } as Bill, todayISO())
    if (wrong.length) return { ok: false, message: `Not recorded yet: ${wrong[0]}.` }
  }
  return settle(row, next, approverId, true)
}

async function settle(row: any, p: any, approverId: number | null, checked = false, extra: string[] = []): Promise<CardAnswer> {
  const locked = p.date ? await lockedReason(ymOf(p.date)) : null
  if (locked) return { ok: false, message: `${locked}: not recorded.` }
  const bill = { type: 'bill', supplier: p.printed ?? p.supplier, invoice: p.invoice ?? '', date: p.date, total: p.total, tax: p.tax ?? null, lines: p.lines } as Bill
  const ctx = await sheetContext(ymOf(p.date || todayISO()), p.date || undefined)
  const r = p.expenseOnly ? { spikes: [], asks: [], problems: [], bigJump: [] } : review(bill, p.lines, ctx, { checked, keep: p.keep })
  // Warnings the numbers can't clear by themselves stay until an owner has looked.
  const stay = checked ? [] : ((p.checks ?? []) as string[]).filter(c => /^(handwritten|numbers typed)/.test(c))
  const checks = [...new Set([...r.problems, ...stay, ...extra])]
  // A new date or total is a new key; a confirmed second delivery keeps its own.
  const key = String(p.key).includes('-2nd-') ? p.key : billKey(p.expenseOnly ? bill.supplier : p.supplier, bill)
  if (key !== p.key && (ctx.log.some(l => l.key === key) || (await isPending(key)))) return { ok: false, message: 'A bill with this date and total is already recorded. Reject this one if it is the same.' }
  const text = p.expenseOnly ? p.text : card(p.supplier, bill, p.lines, r.spikes, checks, ctx, { scanDocId: p.scanDocId, sender: { name: p.sentBy }, expense: p.expense } as Draft, r.asks)
  const next = { ...p, key, text, spikes: r.spikes, asks: r.asks, checks, bigJump: r.bigJump.map(s => s.item), sheetPrices: {} }
  const { data: saved } = await supabase.from('agent_actions').update({ payload: next }).eq('id', row.id).eq('status', 'proposed').select('id')
  if (!saved?.length) return { ok: false, message: 'Already handled.' }
  const rewrite = async (t: string, kb?: InlineKeyboard) => { if (row.notify_chat_id && row.notify_message_id) await editMessageText(row.notify_chat_id, row.notify_message_id, t, kb) }
  if (r.asks.length) { await rewrite(text, askRows(row.id, r.asks[0])); return { ok: true, message: 'Saved. One more question on this bill.' } }
  if (!checked && (checks.length || r.bigJump.length)) { await rewrite(text, [...approveRow(row.id), ...cardExtras(row.id, {})]); return { ok: true, message: 'Saved. One last look before it records.' } }
  const claimed = await claim(row.id, approverId, 'executing')
  if (!claimed) return { ok: false, message: 'Already handled.' }
  const outcome = await executeClaimed(claimed)
  if (outcome.ok && p.scanDocId) await supabase.from('documents').update({ amount: p.total }).eq('id', p.scanDocId)
  const done = outcome.ok ? `✅ Recorded: ${esc(p.printed || p.supplier)} ${rm(Number(p.total) || 0)}.` : `⚠️ Not recorded: ${esc(outcome.error ?? '')}`
  await rewrite(outcome.ok ? `${text.replace(/\n\nApprove to [^\n]*$/, '')}\n\n${done}` : done)
  return { ok: outcome.ok, message: outcome.ok ? `Recorded: ${p.printed || p.supplier} ${rm(Number(p.total) || 0)}.` : `Not recorded: ${outcome.error}. Send the bill again.` }
}

// The sorter's answer with the owner's habit for this shop: `expense` when it can be filed
// without asking (the sorter is sure, or an owner has filed this shop before).
async function sortFor(supplier: string, lines: Bill['lines'], total: number | null, ctx: Context) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  const habit = await habitFor(supplier).catch(() => null)
  const sorted = apiKey
    ? await sortBill({ supplier, lines, total, ctx, categories: (await categories()).map(c => c.name), habit, apiKey }).catch(async e => {
      console.error('[CFO] bill sort failed:', e)
      await alertIfAiDown(e)
      return null
    })
    : null
  if (!sorted) return habit ? { nonFood: undefined, guess: habit, expense: habit } : null
  return { nonFood: sorted.nonFood, guess: sorted.category ?? habit, expense: (sorted.sure ? sorted.category : null) ?? habit ?? undefined }
}

// A bill with nothing on it for the stock sheet: one question at most (which expense
// line), then straight to the Management Report. An Approve card only when its date or
// total may have been misread and no owner has looked at it.
async function fileExpenseBill(draft: Draft, ctx: Context, today: string, draftId?: number): Promise<Outcome> {
  const { bill, sender } = draft
  if (!draft.expense) {
    const id = draftId ?? (await saveDraft(draft))
    if (id && draftId) await supabase.from('agent_actions').update({ payload: draft }).eq('id', id).eq('status', 'proposed')
    if (id) await askExpense(id, draft, bill.lines)
    return out('waiting', 'Read OK. Waiting for the owner to pick the expense category.')
  }
  if (draftId) await closeDraft(draftId)
  const name = bill.supplier
  const key = draft.dupOk ? `${billKey(name, bill)}-2nd-${randomUUID().slice(0, 6)}` : billKey(name, bill)
  if (!draft.dupOk && (ctx.log.some(l => l.key === key) || (await isPending(key)))) {
    await dropFromDrive(draft.driveId)
    await sendMessage(sender.chatId, `📁 Already done: ${esc(name)} ${esc(bill.invoice)}. I didn't add it twice.`)
    return out('duplicate', `Duplicate: ${name} ${rm(bill.total ?? 0)} on this date is already recorded. Nothing was added twice.`)
  }

  const problems: string[] = []
  if (!bill.date) problems.push('date unreadable')
  else if (bill.date > today) problems.push(`date ${shown(bill.date)} is in the future`)
  if (!draft.tapped && !draft.amountOk) {
    if (!totalFits(bill)) problems.push(`lines add to ${rm(bill.lines.reduce((s, l) => s + (l.amount ?? 0), 0))}, bill says ${rm(bill.total ?? 0)}`)
    if (bill.handwritten) problems.push('handwritten bill: check the total against the photo')
  }
  const text = [
    `🧾 <b>${esc(name)}</b> · ${bill.date ? shown(bill.date) : 'no date'} · ${esc(bill.invoice || 'no invoice no.')}`,
    `Total <b>${rm(bill.total ?? 0)}</b> → <b>${esc(draft.expense)}</b>${draft.scanDocId ? ` · scanned by ${esc(sender.name)}` : ''}`,
    esc(bill.lines.slice(0, 5).map(l => l.text).join(', ')) + (bill.lines.length > 5 ? '…' : ''),
    ...(problems.length ? ['', ...problems.map(p => `⚠️ ${esc(p)}`)] : []),
    '', 'Approve to file it on the Management Report? It is not food cost.',
  ].join('\n')
  const payload = {
    key, text, date: bill.date, supplier: name, printed: name, invoice: bill.invoice, total: bill.total,
    lines: bill.lines.map(l => ({ ...l, item: NOT_STOCK })), spikes: [], expenseOnly: true, expense: draft.expense,
    fileId: draft.fileId, storagePath: draft.storagePath, scanDocId: draft.scanDocId, mime: draft.mime, sentBy: sender.name,
    driveId: draft.driveId, driveLink: draft.driveLink, checks: problems,
  }
  if (!problems.length) {
    const done = await runAutopilot('stock-receipt', { ...payload, auto: true, idempotencyKey: `stock:${key}:auto` })
    if (done?.result?.kind === 'stock_receipt') {
      await sendWithButtons(sender.approvalChat, filedText(payload), filedRows(done.row.id))
      if (sender.approvalChat !== sender.chatId) await sendMessage(sender.chatId, `✅ Recorded: ${esc(name)} ${rm(bill.total ?? 0)}.`)
      return out('recorded', `Recorded: ${name} ${rm(bill.total ?? 0)}, ${draft.expense}. Not food cost.`)
    }
    // Sent again after an Undo, or the filing failed: the owner decides.
  }
  const row = await proposeAndNotify({
    agentKey: 'stock-receipt', idempotencyKey: `stock:${key}:${randomUUID()}`, payload, chatId: sender.approvalChat, text,
    expiresInH: BILL_OPEN_H, extraRows: id => [[{ text: '✏️ Change category', callback_data: `exc:${id}` }]],
  })
  if (row && sender.approvalChat !== sender.chatId) await sendMessage(sender.chatId, `📨 Got it: ${esc(name)} ${rm(bill.total ?? 0)}. Sent to the owner to approve.`)
  return row ? out('waiting', `Read OK: ${name} ${rm(bill.total ?? 0)}. Waiting for the owner to approve.`) : out('error', 'Could not send this to the owner. Please try again.')
}

const filedText = (p: any) =>
  `📂 <b>${esc(p.printed || p.supplier)}</b> ${rm(Number(p.total) || 0)} → <b>${esc(p.expense || 'Others')}</b>\n` +
  `Filed on the Management Report${p.date ? `, ${shown(p.date)}` : ''}. Not food cost, so it's not in COGS.`
const filedRows = (id: number): InlineKeyboard => [[
  { text: '✏️ Change category', callback_data: `exc:${id}` }, { text: '↩️ Undo', callback_data: `sun:${id}` },
]]

async function loadReceipt(id: number) {
  const { data } = await supabase.from('agent_actions').select('id, status, payload, result, expires_at, notify_chat_id, notify_message_id')
    .eq('id', id).eq('agent_key', 'stock-receipt').maybeSingle()
  if (!data || data.result?.removed) return null
  if (data.status === 'proposed' && new Date(data.expires_at).getTime() > Date.now()) return data
  return data.status === 'executed' && data.result?.kind === 'stock_receipt' ? data : null
}

// "Not food" on an Approve card, or "Change category": the expense lines to pick from.
export async function askBillCategory(id: number, chatId: number): Promise<string> {
  const row = await loadReceipt(id)
  if (!row) return 'Already handled.'
  const cats = await categories()
  const rows: InlineKeyboard = []
  for (let i = 0; i < cats.length; i += 2) rows.push(cats.slice(i, i + 2).map(c => ({ text: c.name.slice(0, 32), callback_data: `exs:${id}:${c.id}` })))
  await sendWithButtons(chatId, `${esc(row.payload.printed || row.payload.supplier)} <b>${rm(Number(row.payload.total) || 0)}</b>: the whole bill goes to which Management Report line?`, rows)
  return 'Pick the category.'
}

// The whole bill as one expense. On a waiting Approve card this is the owner's decision
// and files it; on a bill already filed as an expense it moves it to the new line; on one
// already in the stock sheet it takes it out of there and COGS first.
export async function setBillCategory(id: number, category: string, approverId: number | null): Promise<string> {
  const row = await loadReceipt(id)
  if (!row) return 'Already handled.'
  const p = row.payload
  const name = p.printed || p.supplier
  if (row.status === 'executed' && !p.expenseOnly) {
    const locked = p.date ? await lockedReason(ymOf(p.date)) : null
    if (locked) return `${esc(locked)}. Not changed.`
    // The expense goes in first under its own key, and comes back out if the sheet refuses.
    const next = { ...p, key: `${p.key}-exp`, expense: category, expenseOnly: true, spikes: [], sheetPrices: {}, lines: (p.lines ?? []).map((l: any) => ({ ...l, item: NOT_STOCK })) }
    const result = await recordExpenseBill(next)
    if (result.kind !== 'stock_receipt') return 'Already moved.'
    try {
      await removeReceipt(p.key)
    } catch (e) {
      await dropAppCopies(next)
      throw e
    }
    await dropAppCopies(p)
    await supabase.from('agent_actions').update({ payload: next, result }).eq('id', id)
    const prices = await dropPriceCards(p.key, approverId)
    await restorePrices(p, row.result)
    await rememberHabit(name, category).catch(() => {})
    return `📂 ${esc(name)} ${rm(Number(p.total) || 0)} moved to ${esc(category)}, out of the stock sheet and COGS.${prices ? ' Its price-up card is closed too.' : ''}`
  }
  if (row.status === 'executed') {
    const { data: moved, error } = await supabase.from('records').select('id, meta').eq('meta->>key', p.key).eq('meta->>source', 'stock-others').neq('status', 'reversed')
    if (error || !moved?.length) return 'Could not find that bill on the Management Report. Nothing changed.'
    for (const r of moved) {
      const { error: e } = await supabase.from('records').update({ title: `${name} — ${category}`, meta: { ...r.meta, expense: category } }).eq('id', r.id)
      if (e) return 'Could not change it. Please try again.'
    }
    await supabase.from('agent_actions').update({ payload: { ...p, expense: category } }).eq('id', id)
    await rememberHabit(name, category).catch(() => {})
    return `✏️ ${esc(name)} ${rm(Number(p.total) || 0)} moved to ${esc(category)}.`
  }
  const next = {
    ...p, expense: category, expenseOnly: true, spikes: [], sheetPrices: {}, asks: [], checks: [], bigJump: [],
    key: p.expenseOnly ? p.key : billKey(name, { invoice: p.invoice, date: p.date, total: p.total } as Bill),
    lines: (p.lines ?? []).map((l: any) => ({ ...l, item: NOT_STOCK })),
  }
  const { data: saved } = await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed').select('id')
  const claimed = saved?.length ? await claim(id, approverId, 'executing') : null
  if (!claimed) return 'Already handled.'
  const outcome = await executeClaimed(claimed)
  if (row.notify_chat_id && row.notify_message_id) await editMessageText(row.notify_chat_id, row.notify_message_id, outcome.ok ? filedText(next) : `⚠️ Not filed: ${esc(outcome.error ?? '')}`, outcome.ok ? filedRows(id) : undefined)
  if (!outcome.ok) return `⚠️ It could not be filed: ${esc(outcome.error ?? '')}. Send the bill again.`
  await rememberHabit(name, category).catch(() => {})
  return `📂 ${esc(name)} ${rm(Number(p.total) || 0)} filed to ${esc(category)}. Nothing in COGS.`
}

// Prices a bill changed when it went in, put back when it comes out, unless the sheet has
// moved on since.
async function restorePrices(p: any, result: any): Promise<void> {
  const set = (result?.prices ?? []) as { item: string; old: number; price: number }[]
  if (!set.length || !p.date) return
  try {
    const ctx = await sheetContext(ymOf(p.date))
    for (const s of set) {
      const now = Number(ctx.items.find(i => i.name === s.item)?.price)
      if (s.old > 0 && Math.abs(now - s.price) < 0.005) await setPrice(ymOf(p.date), s.item, s.old)
    }
  } catch (e) { console.error('[CFO] old prices not put back:', e) }
}

// Price-up cards still waiting from a bill that no longer counts: closed, prices untouched.
async function dropPriceCards(key: string, approverId: number | null): Promise<number> {
  const { data } = await supabase.from('agent_actions').select('id, idempotency_key, notify_chat_id, notify_message_id').eq('agent_key', 'stock-price').eq('status', 'proposed')
  let closed = 0
  for (const r of (data ?? []).filter(r => String(r.idempotency_key).startsWith(`stockprice:${key}:`))) {
    if (!(await claim(r.id, approverId, 'rejected'))) continue
    closed++
    if (r.notify_chat_id && r.notify_message_id) await editMessageText(r.notify_chat_id, r.notify_message_id, '❌ Closed: the bill behind this price was taken out. The price is unchanged.')
  }
  return closed
}

// Where an invoice number has already been seen: recorded in the sheet, on an Approve
// card, or on another bill still waiting for an answer. Null when it's new or has no
// usable number (handwritten bills often have none).
const invoiceNo = (s?: string | null) => normal(s || '').replace(/ /g, '')
async function sameInvoice(bill: Bill, ctx: Context, selfId?: number): Promise<Twin | null> {
  const no = invoiceNo(bill.invoice)
  if (no.length < 4 || !/\d/.test(no)) return null
  const now = new Date().toISOString()
  const { data } = await supabase.from('agent_actions').select('id, agent_key, status, expires_at, proposed_at, payload, result')
    .in('agent_key', ['stock-receipt', 'stock-draft']).in('status', ['proposed', 'executed'])
    .gt('proposed_at', new Date(Date.now() - 120 * 86_400_000).toISOString())
  for (const row of data ?? []) {
    if (row.id === selfId) continue
    if (row.status === 'proposed' && row.expires_at <= now) continue // timed out, never recorded
    if (row.result?.removed) continue
    const p = row.payload ?? {}
    const other = row.agent_key === 'stock-draft' ? p.bill?.invoice : p.invoice
    if (invoiceNo(other) !== no) continue
    if (row.agent_key === 'stock-draft') {
      if (row.status === 'proposed') return twinOf(row, 'still waiting for an answer')
      continue // a finished question: its Approve card is the row that counts
    }
    return twinOf(row, row.status === 'proposed' ? 'waiting for Approve' : 'already recorded')
  }
  // Keyed into the stock sheet's log some other way (no app record of who sent it).
  if (ctx.log.some(l => l.key.replace(/-/g, '').endsWith(no))) return { label: `Inv ${bill.invoice}`, sentBy: '', at: '', state: 'already in the stock sheet' }
  return null
}

// An earlier bill's row (a question still open, or its Approve card) as a Twin.
function twinOf(row: any, state: string): Twin {
  const p = row.payload ?? {}
  const draft = row.agent_key === 'stock-draft'
  const b = draft ? p.bill ?? {} : p
  const name = draft ? b.supplier : p.printed || p.supplier
  return {
    label: `${name || 'a bill'} · ${rm(Number(b.total) || 0)}${b.invoice ? ` · Inv ${b.invoice}` : ''}`,
    sentBy: (draft ? p.sender?.name : p.sentBy) || '', at: row.proposed_at, state, date: b.date ?? null, items: (b.lines ?? []).length,
    storagePath: p.storagePath, fileId: p.fileId, driveLink: p.driveLink, mime: p.mime, scanDocId: p.scanDocId,
  }
}

const hasInvoiceNo = (bill: Bill) => { const no = invoiceNo(bill.invoice); return no.length >= 4 && /\d/.test(no) }
const cents = (n: unknown) => Math.round((Number(n) || 0) * 100)
const amounts = (lines: { amount?: number | null }[] = []) => lines.map(l => cents(l.amount)).sort((a, b) => a - b).join(',')
// Two invoice numbers one misread character apart (one changed, added or dropped).
function oneOff(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
}
// Could these be the same paper? Either has no number, or the numbers are one misread apart.
const numbersFit = (other: string | null | undefined, bill: Bill) => {
  const mine = invoiceNo(bill.invoice)
  const theirs = invoiceNo(other)
  return !hasInvoiceNo(bill) || theirs.length < 4 || oneOff(mine, theirs)
}
// What a line is: its stock row when the sheet knows it, else its words ("Baby Ice").
const words = (t: unknown) => new Set(String(t ?? '').toUpperCase().split(/[^A-Z]+/).filter(w => w.length >= 3))
// Two lines are different things when they go to different stock rows, or share no word
// and the quantity differs too (ice 7 bags vs gas 1 tong, both RM 28). The same paper read
// twice keeps its words ("Crashed Ice" / "Crushed Ice" still share ICE).
function differentThing(ctx: Context, x: any, y: any): boolean {
  const ix = x.item || matchItem(ctx, x.text || '')
  const iy = y.item || matchItem(ctx, y.text || '')
  if (ix && iy && ix !== NOT_STOCK && iy !== NOT_STOCK && ix !== iy) return true
  const wx = words(x.text)
  const shared = [...words(y.text)].some(w => wx.has(w))
  return !shared && Number(x.qty) !== Number(y.qty)
}
const byAmount = (lines: any[]) => [...lines].sort((p, q) => cents(p.amount) - cents(q.amount))
const sameBill = (ctx: Context, a: { date?: string | null; total?: number | null; lines?: any[] }, b: Bill) => {
  if (!a.date || a.date !== b.date || Math.abs(cents(a.total) - cents(b.total)) > 1) return false
  if (!(a.lines?.length && b.lines.length)) return true
  if (amounts(a.lines) !== amounts(b.lines)) return false
  const x = byAmount(a.lines)
  const y = byAmount(b.lines)
  return !x.some((l, i) => differentThing(ctx, l, y[i]))
}

// Another bill with the same date, total and line amounts, from any shop name: recorded,
// waiting for Approve, or waiting on a question. Says which, so the owner can tell them apart.
async function lookalike(bill: Bill, ctx: Context, selfId?: number): Promise<Twin | null> {
  if (!bill.date || !(Number(bill.total) > 0)) return null
  const now = new Date().toISOString()
  const { data } = await supabase.from('agent_actions').select('id, agent_key, status, expires_at, proposed_at, payload, result')
    .in('agent_key', ['stock-receipt', 'stock-draft']).in('status', ['proposed', 'executed'])
    .gt('proposed_at', new Date(Date.now() - 120 * 86_400_000).toISOString())
  for (const row of data ?? []) {
    if (row.id === selfId) continue
    if (row.status === 'proposed' && row.expires_at <= now) continue
    if (row.result?.removed || row.result?.kind === 'stock_duplicate') continue
    const p = row.payload ?? {}
    if (row.agent_key === 'stock-draft') {
      if (row.status !== 'proposed' || !p.bill || !sameBill(ctx, p.bill, bill) || !numbersFit(p.bill.invoice, bill)) continue
      return twinOf(row, 'still waiting for an answer')
    }
    if (!sameBill(ctx, p, bill) || !numbersFit(p.invoice, bill)) continue
    return twinOf(row, row.status === 'proposed' ? 'waiting for Approve' : 'already recorded')
  }
  // Keyed in the sheet's log before (same shop, date and total).
  const supplier = matchSupplier(ctx, bill.supplier)
  if (supplier && ctx.log.some(l => l.key === billKey(supplier, bill))) return { label: `${supplier} · ${rm(bill.total ?? 0)}`, sentBy: '', at: '', state: 'already in the stock sheet', date: bill.date }
  return null
}

async function askDuplicate(id: number, draft: Draft, twin: Twin): Promise<void> {
  const b = draft.bill
  const chat = draft.sender.approvalChat
  // Both photos first (NEW, then EARLIER), so the owner can compare them by eye.
  const [mine, theirs] = await Promise.all([
    draftBase64(draft).catch(() => null),
    (twin.storagePath ? scanBase64(twin.storagePath) : twin.fileId ? fileBase64(twin.fileId) : Promise.resolve(null)).catch(() => null),
  ])
  await sendFiles(chat, [
    { caption: 'NEW (just sent)', base64: mine, mime: draft.mime },
    { caption: `EARLIER (${twin.state})`, base64: theirs, mime: twin.mime || 'image/jpeg' },
  ]).catch(e => console.error('[CFO] duplicate photos failed:', e))
  const items = b.lines.length && twin.items ? `${b.lines.length} of ${twin.items} items look alike ✓` : 'items not compared'
  await askMsg(id, 
    chat,
    `⚠️ <b>POSSIBLE DUPLICATE, please check</b>\n\n` +
      `<b>NEW (just sent)</b>\n  ${esc(b.supplier || 'Shop name not readable')} · ${b.date ? shown(b.date) : 'no date'} · <b>${rm(b.total ?? 0)}</b> · ${b.invoice ? `Inv ${esc(b.invoice)}` : 'no inv no.'}\n` +
      `  sent by ${esc(draft.sender.name)}, ${whenKL(new Date().toISOString())}\n\n` +
      `<b>EARLIER</b>\n  ${esc(twin.label)}\n` +
      `${twin.sentBy || twin.at ? `  sent by ${esc(twin.sentBy || 'someone')}${twin.at ? `, ${whenKL(twin.at)}` : ''}\n` : ''}` +
      `  <b>${esc(twin.state.toUpperCase())}</b>\n\n` +
      `Matches: date ✓  total ✓  ${items}${hasInvoiceNo(b) ? '\nInvoice no. is one character off the other one.' : ''}`,
    rows([
      { text: '🗑 Same bill: throw away NEW', callback_data: `smd:${id}:d` },
      { text: '✅ Different delivery: record NEW', callback_data: `smd:${id}:r` },
    ]),
    replyTo(draft),
  )
}

// Handwritten cash bills get misread (28 read as 29). Lines whose price isn't the stock
// sheet's price, with the sheet's price, for the "Use sheet price" button.
function offSheetPrice(lines: (Bill['lines'][number] & { item: string })[], ctx: Context): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of lines) {
    const sheet = Number(ctx.items.find(i => i.name === l.item)?.price)
    if (l.item && l.item !== NOT_STOCK && sheet > 0 && l.price != null && Math.abs(l.price - sheet) > 0.005) out[l.item] = sheet
  }
  return out
}

function sheetPriceRow(id: number, prices: Record<string, number>): InlineKeyboard {
  const items = Object.entries(prices)
  if (!items.length) return []
  const label = items.length === 1 ? `✏️ Use sheet price RM${items[0][1].toFixed(2)}` : `✏️ Use sheet prices (${items.length} items)`
  return [[{ text: label, callback_data: `ssp:${id}` }]]
}

// The "Use sheet price" tap: each line that was off takes the sheet's price, the total
// follows, and the Approve card is rewritten in place. Only while it's still waiting.
export async function useSheetPrices(id: number): Promise<string> {
  const { data: row } = await supabase.from('agent_actions').select('*')
    .eq('id', id).eq('agent_key', 'stock-receipt').eq('status', 'proposed').maybeSingle()
  if (!row) return 'This bill is already decided.'
  const p = row.payload
  const prices: Record<string, number> = p.sheetPrices ?? {}
  if (!Object.keys(prices).length) return 'Nothing to change.'

  let before = 0
  let after = 0
  const lines = (p.lines as (Bill['lines'][number] & { item: string })[]).map(l => {
    const price = prices[l.item]
    if (price == null) return l
    const amount = Math.round((l.qty ?? 1) * price * 100) / 100
    before += Number(l.amount) || 0
    after += amount
    return { ...l, price, amount }
  })
  const total = Math.round((Number(p.total) - before + after) * 100) / 100
  const bill: Bill = { type: 'bill', supplier: p.printed ?? p.supplier, invoice: p.invoice ?? '', date: p.date, total, lines }
  const ctx = await sheetContext(ymOf(p.date), p.date)
  const spikes = spikesIn(lines, ctx.log, p.date)
  const text = card(p.supplier, bill, lines, spikes, billProblems(bill, todayISO()), ctx, { scanDocId: p.scanDocId, sender: { name: p.sentBy }, expense: p.expense } as Draft)
  const payload = { ...p, lines, total, spikes, text, key: billKey(p.supplier, bill), sheetPrices: {}, checks: billProblems(bill, todayISO()), bigJump: [] }

  const { data: saved } = await supabase.from('agent_actions').update({ payload }).eq('id', id).eq('status', 'proposed').select('id')
  if (!saved?.length) return 'This bill is already decided.'
  if (row.notify_chat_id && row.notify_message_id) await editMessageText(row.notify_chat_id, row.notify_message_id, text, approveRow(id))
  return `Changed to the sheet price. Total now ${rm(total)}.`
}

function card(supplier: string, bill: Bill, lines: (Bill['lines'][number] & { item: string })[], spikes: Spike[], problems: string[], ctx: Context, draft: Draft, asks: CountAsk[] = []): string {
  const body = lines.map(l =>
    l.item === NOT_STOCK
      ? `• ${esc(l.text)}: Others${draft.expense ? ` → ${esc(draft.expense)}` : ''}, RM${l.amount?.toFixed(2) ?? '?'}`
      : `• ${esc(l.item)}: ${l.qty ?? '?'} ${esc(l.unit)} × RM${l.price?.toFixed(2) ?? '?'} = <b>RM${l.amount?.toFixed(2) ?? '?'}</b>`,
  )
  const parts = [
    `🧾 <b>${esc(supplier)}</b> · ${bill.date ? shown(bill.date) : 'no date'} · ${esc(bill.invoice || 'no invoice no.')}`,
    `Total <b>${rm(bill.total ?? 0)}</b>${draft.scanDocId ? ` · scanned by ${esc(draft.sender.name)}` : ''}`,
    ...body,
  ]
  if (spikes.length) {
    parts.push('', ...spikes.map(s => {
      const item = ctx.items.find(i => i.name === s.item)
      return `🔺 ${esc(s.item)}: ${s.base.toFixed(2)} → <b>${s.price.toFixed(2)}</b> (+${s.percent}%)${perUnit(item, s.price)}`
    }))
  }
  if (problems.length) parts.push('', ...problems.map(p => `⚠️ ${esc(p)}`))
  if (asks.length) return [...parts, '', `❓ <b>${esc(askText(asks[0]))}</b>`, 'Tap one, or type another number in the app: Approvals.'].join('\n')
  // Ice and gas bills are often keyed into the sheet by hand as well, so ask before adding.
  // OTHERS holds many unrelated bills a day, so money already there says nothing about this one.
  const already = supplier === OTHERS ? undefined : ctx.filled?.find(f => f.supplier === supplier && f.amount > 0)
  if (already && bill.date) {
    parts.push('', `❓ The sheet already has <b>${rm(already.amount)}</b> under ${esc(supplier)} on ${shown(bill.date)}, maybe keyed in by hand.`,
      'Same bill? Tap Reject so it isn\'t counted twice. A second bill that day? Tap Approve.')
    return parts.join('\n')
  }
  parts.push('', 'Approve to record in the stock sheet?')
  return parts.join('\n')
}

// Sends a bill's question and remembers which Telegram message holds it, so an answer
// given in the app can take its buttons away and say so in the chat.
async function askMsg(id: number, chat: number, text: string, kb: InlineKeyboard, replyTo?: number): Promise<void> {
  const msg = await sendWithButtons(chat, text, kb, replyTo)
  if (msg) await attachNotify(id, chat, msg)
}

async function saveDraft(draft: Draft): Promise<number | null> {
  const row = await propose({ agentKey: 'stock-draft', idempotencyKey: `stockdraft:${randomUUID()}`, payload: draft, expiresInH: BILL_OPEN_H })
  if (!row) await sendMessage(draft.sender.chatId, '⚠️ I could not hold that receipt for checking. Please send it again.')
  return row?.id ?? null
}

async function closeDraft(id: number): Promise<void> {
  const row = await claim(id, null, 'executing')
  if (row) await markExecuted(id, { kind: 'stock_draft_done' })
}

async function isPending(key: string): Promise<boolean> {
  const { data } = await supabase
    .from('agent_actions')
    .select('id')
    .eq('agent_key', 'stock-receipt')
    .eq('status', 'proposed')
    .eq('payload->>key', key)
    .gt('expires_at', new Date().toISOString())
    .limit(1)
  return Boolean(data?.length)
}

const rows = (buttons: InlineKeyboard[number]): InlineKeyboard => buttons.map(b => [b])

// Which bill a question is about: shop, date, invoice no. and total on every question, so
// a batch of 20 bills can't be mixed up. In the chat the bill was sent in, the question is
// also a reply to the bill's own photo.
function aboutBill(d: Draft): string {
  const b = d.bill
  return `🧾 <b>${esc(b.supplier || 'Shop name not readable')}</b> · ${b.date ? shown(b.date) : 'no date'} · ` +
    `${b.invoice ? `Inv <b>${esc(b.invoice)}</b>` : 'no invoice no.'} · Total <b>${rm(b.total ?? 0)}</b>` +
    `${d.scanDocId ? ` · scanned by ${esc(d.sender.name)}` : ''}`
}
const replyTo = (d: Draft): number | undefined =>
  d.msg?.message_id && Number(d.msg.chat?.id) === Number(d.sender.approvalChat) ? Number(d.msg.message_id) : undefined

async function askSupplier(id: number, draft: Draft, ctx: Context): Promise<void> {
  const { bill, sender } = draft
  const names = [...new Set(ctx.suppliers.map(s => s.name))].filter(n => n !== OTHERS)
  let guess = candidates(bill.supplier, names)
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (!guess.length && apiKey) {
    const about = `${bill.supplier}; ${bill.lines.map(l => l.text).join(', ')}`.slice(0, 400)
    guess = await guessNames(about, names, apiKey, 'supplier').catch(e => {
      console.error('[CFO] supplier guess failed:', e)
      return []
    })
  }
  // Buttons carry the column, so a guess list that changes later can't pick the wrong one.
  const column = (name: string) => ctx.suppliers.find(s => s.name === name)?.col
  await askMsg(id, 
    sender.approvalChat,
    `${aboutBill(draft)}\n\n🏷 New supplier: <b>${esc(bill.supplier || 'name not readable')}</b>. Which Purchase column is this?\n` +
      `Not food or packaging? Tap "Not food" and it goes to the Management Report.`,
    rows([
      ...guess.map(name => ({ text: name.slice(0, 40), callback_data: `sms:${id}:k${column(name)}` })),
      ...(bill.supplier && !bill.supplier.startsWith('No name') ? [{ text: `➕ New supplier: ${bill.supplier}`.slice(0, 40), callback_data: `sms:${id}:n` }] : []),
      { text: 'OTHERS column', callback_data: `sms:${id}:o` },
      { text: '🧾 Not food: Management Report', callback_data: `sms:${id}:x` },
      ...(draft.undo?.length ? [{ text: '↩️ Back', callback_data: `smb:${id}` }] : []),
      { text: '🛑 Cancel this bill', callback_data: `sms:${id}:c` },
    ]),
    replyTo(draft),
  )
}

// What this supplier's earlier approved bills were matched to, most often first. A gas
// bill that only says "14kg" is still GAS TONG.
async function boughtBefore(supplier: string, names: string[]): Promise<string[]> {
  const { data } = await supabase.from('agent_actions').select('payload').eq('agent_key', 'stock-receipt').eq('status', 'executed')
    .eq('payload->>supplier', supplier).order('id', { ascending: false }).limit(20)
  const count = new Map<string, number>()
  for (const row of data ?? []) {
    for (const l of (row.payload?.lines ?? []) as { item?: string }[]) {
      if (l.item && l.item !== NOT_STOCK && names.includes(l.item)) count.set(l.item, (count.get(l.item) ?? 0) + 1)
    }
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 3)
}

async function askItem(id: number, draft: Draft, ctx: Context, index: number): Promise<void> {
  const line = draft.bill.lines[index]
  const names = ctx.items.map(i => i.name)
  const supplier = matchSupplier(ctx, draft.bill.supplier) ?? draft.bill.supplier
  // Word matches miss Malay names (BEBOLA AYAM is CHICKEN BALL), so the AI's picks come
  // before word matches, and what this supplier usually sells comes before both. The AI
  // is told the supplier too, since a line like "14kg" means nothing on its own.
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  const [usual, smart] = await Promise.all([
    boughtBefore(supplier, names),
    apiKey
      ? guessNames(`${line.text} (on a bill from ${supplier})`, names, apiKey, 'item').catch(e => {
        console.error('[CFO] item guess failed:', e)
        return [] as string[]
      })
      : Promise.resolve([] as string[]),
  ])
  const guess = [...new Set([...usual, ...smart, ...candidates(line.text, names)])].slice(0, 6)
  await askMsg(id, 
    draft.sender.approvalChat,
    `${aboutBill(draft)}

🥬 Line ${index + 1} of ${draft.bill.lines.length}: <b>${esc(line.text)}</b> (${line.qty ?? '?'} ${esc(line.unit)} × RM${line.price?.toFixed(2) ?? '?'} = RM${line.amount?.toFixed(2) ?? '?'}).\n` +
      `Which stock row is it? Not an ingredient: tap Others, it stays out of COGS but the money stays on the Purchase tab. ` +
      `A new ingredient: tap Cancel, add it to the sheet, and resend.`,
    rows([
      ...guess.map(name => ({ text: name.slice(0, 40), callback_data: `smi:${id}:${index}:r${ctx.items.find(i => i.name === name)?.row}` })),
      { text: '✏️ Type the stock row', callback_data: `smt:${id}:${index}` },
      { text: 'Others (not COGS)', callback_data: `smi:${id}:${index}:x` },
      { text: '🧾 Whole bill not food (utilities…)', callback_data: `smi:${id}:${index}:a` },
      ...(draft.undo?.length ? [{ text: '↩️ Back', callback_data: `smb:${id}` }] : []),
      { text: '🛑 Cancel this bill', callback_data: `smi:${id}:${index}:c` },
    ]),
    replyTo(draft),
  )
}

// The bill's lines that aren't stock: which Management Report expense are they?
async function askExpense(id: number, draft: Draft, others: { text: string; amount?: number | null }[]): Promise<void> {
  const sum = others.reduce((s, l) => s + (Number(l.amount) || 0), 0)
  const list = others.slice(0, 5).map(l => esc(l.text)).join(', ')
  const cats = await categories()
  await askMsg(id, 
    draft.sender.approvalChat,
    `${aboutBill(draft)}

${list}${others.length > 5 ? '…' : ''} = <b>${rm(draft.nonFood ? draft.bill.total ?? sum : sum)}</b> is not food cost.
` +
      `Which expense is it? It goes to the Management Report${draft.nonFood ? ', no other step' : ", and stays in the sheet's OTHERS column"}.`,
    [
      ...cats.filter(c => c.name === draft.guess).map(c => [{ text: `⭐ ${c.name}`.slice(0, 40), callback_data: `sxc:${id}:${c.id}` }]),
      ...categoryKeyboard('sxc', id, cats),
      [{ text: draft.nonFood ? '↩️ Back: it has food on it' : '↩️ Back: a line is wrong', callback_data: `smb:${id}` }],
    ],
    replyTo(draft),
  )
}

// Saves an answer's matches and remembers what they replaced, so Back can put them back.
async function learn(id: number, draft: Draft, ctx: Context, pairs: { kind: 'item' | 'supplier'; text: string; target: string }[]): Promise<Draft> {
  const step = pairs.map(p => ({
    kind: p.kind, text: p.text,
    prev: ctx.aliases.find(a => a.kind === p.kind && normal(a.text) === normal(p.text))?.target ?? '',
  }))
  for (const p of pairs) await addAlias(p.kind, p.text, p.target)
  const next = { ...draft, undo: [...(draft.undo ?? []), step] }
  await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed')
  return next
}

// Back: undoes this bill's last answer and asks it again. With no answer to undo (the
// match came from an earlier bill), the not-food lines are asked again instead. A blank
// match counts as none.
async function goBack(id: number, draft: Draft, ctx: Context): Promise<{ toast: string }> {
  // Sorted as not food by mistake: the usual supplier and stock row questions instead.
  if (draft.nonFood) {
    const next: Draft = { ...draft, nonFood: false, guess: undefined, expense: undefined, tapped: undefined }
    await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed')
    await advance(next, id)
    return { toast: 'OK, checking its lines against the stock sheet.' }
  }
  const step = draft.undo?.at(-1)
  let lines: string[]
  if (step) {
    for (const u of step) await addAlias(u.kind, u.text, u.prev)
    lines = step.filter(u => u.kind === 'item').map(u => u.text)
  } else {
    const history = await pastBills().catch(() => [])
    const supplier = matchSupplier(ctx, draft.bill.supplier) ?? draft.bill.supplier
    lines = draft.bill.lines.filter(l => (matchItem(ctx, l.text) ?? usualItemFor(history, supplier, l.text)) === NOT_STOCK).map(l => l.text)
    if (!lines.length) return { toast: 'Nothing to go back to. Cancel the bill to start over.' }
    for (const text of lines) await addAlias('item', text, '')
  }
  const next: Draft = { ...draft, undo: (draft.undo ?? []).slice(0, -1), reask: [...new Set([...(draft.reask ?? []), ...lines])], expense: undefined }
  await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed')
  await advance(next, id)
  return { toast: step ? 'Gone back one step. Answer it again.' : 'Asking the not-food lines again.' }
}

// A category picked (tapped or typed) for a stock bill's Others lines.
export async function answerStockCategory(id: number, name: string): Promise<{ toast: string }> {
  const row = await loadDraft(id)
  if (!row || row.agent_key !== 'stock-draft') return { toast: 'Already handled.' }
  const draft = { ...(row.payload as Draft), expense: name, tapped: true }
  await rememberHabit(draft.bill.supplier, name).catch(() => {})
  await supabase.from('agent_actions').update({ payload: draft }).eq('id', id).eq('status', 'proposed')
  await advance(draft, id)
  return { toast: `Saved as ${name}.` }
}

// "Type the stock row": for when the right row isn't among the buttons. The prompt's
// words let a reply to it be traced back to the bill and line.
export const typeRowPrompt = (id: number, index: number) =>
  `✏️ Reply to this message with the stock row name for bill #${id}, line ${index + 1}. Part of the name is enough, e.g. "sen lek".`
export const typedRowFor = (text: string): { id: number; index: number } | null => {
  const m = text.match(/stock row name for bill #(\d+), line (\d+)/)
  return m ? { id: Number(m[1]), index: Number(m[2]) - 1 } : null
}

// A typed row name: one clear match is saved, a few close ones come back as buttons.
export async function answerTypedRow(id: number, index: number, typed: string): Promise<string> {
  const row = await loadDraft(id)
  if (!row || row.agent_key !== 'stock-draft') return 'That bill is already handled.'
  const draft = row.payload as Draft
  const line = draft.bill.lines[index]
  if (!line) return 'That line has gone. Send the bill again.'
  const ctx = await sheetContext(ymOf(draft.bill.date || todayISO()))
  const names = ctx.items.map(i => i.name)
  const exact = names.find(n => normal(n) === normal(typed))
  const close = exact ? [exact] : candidates(typed, names, 8)
  if (close.length === 1) {
    await advance(await learn(id, draft, ctx, [{ kind: 'item', text: line.text, target: close[0] }]), id)
    return `Saved: ${line.text} is ${close[0]}. I will remember this.`
  }
  if (!close.length) return `No stock row looks like "${typed}". Type another part of the name, or add the row to the sheet and resend the bill.`
  await askMsg(id, 
    draft.sender.approvalChat,
    `${aboutBill(draft)}

🥬 Line ${index + 1}: <b>${esc(line.text)}</b>. Which of these stock rows?`,
    rows([
      ...close.map(name => ({ text: name.slice(0, 40), callback_data: `smi:${id}:${index}:r${ctx.items.find(i => i.name === name)?.row}` })),
      { text: '✏️ Type the stock row', callback_data: `smt:${id}:${index}` },
    ]),
  )
  return 'Pick one above.'
}

// Carries on a waiting bill whose questions are already answered (e.g. the same text was
// matched on another bill since). From the Approvals page.
export async function resumeDraft(id: number): Promise<string> {
  const row = await loadDraft(id)
  if (!row || row.agent_key !== 'stock-draft') return 'Already handled.'
  return (await advance(row.payload as Draft, id)).text
}

async function loadDraft(id: number): Promise<ActionRow | null> {
  const { data } = await supabase.from('agent_actions').select('*').eq('id', id).eq('status', 'proposed').maybeSingle()
  return (data as ActionRow) ?? null
}

// A tap on one of the question buttons. Returns the toast.
// An owner says the whole bill isn't food: straight to its expense line.
async function notFood(id: number, draft: Draft): Promise<{ toast: string }> {
  const next: Draft = { ...draft, nonFood: true, guess: undefined, expense: undefined }
  await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed')
  const res = await advance(next, id)
  return { toast: res.state === 'recorded' ? res.text : 'Not food. Pick the expense category.' }
}

export async function answerStockQuestion(data: string): Promise<{ toast: string }> {
  const [verb, idStr, a, b] = data.split(':')
  const id = Number(idStr)
  if (verb === 'smk') return { toast: (await confirmAmounts(id, null, 'owner')).text }
  const row = await loadDraft(id)
  if (!row) return { toast: 'Already handled.' }
  let draft = row.payload as Draft
  if (verb === 'smd') {
    if (a === 'd') {
      await closeDraft(id)
      await dropFromDrive(draft.driveId)
      await sendMessage(draft.sender.approvalChat, `🗑 Thrown away the NEW bill: ${esc(draft.bill.supplier || 'bill')} ${rm(draft.bill.total ?? 0)} on ${draft.bill.date ? shown(draft.bill.date) : 'no date'}, sent by ${esc(draft.sender.name)}. The EARLIER one stays. Nothing was recorded twice.`)
      // The staff member's Scan page turns red: duplicate, removed.
      if (draft.scanDocId) await supabase.from('documents').update({ scan_state: 'duplicate', scan_note: 'Duplicate: same bill as one sent before. The owner removed it.', status: 'rejected' }).eq('id', draft.scanDocId)
      return { toast: 'Thrown away as a duplicate.' }
    }
    const next = { ...draft, dupOk: true }
    await supabase.from('agent_actions').update({ payload: next }).eq('id', id).eq('status', 'proposed')
    await advance(next, id)
    return { toast: 'Recording it as a second bill.' }
  }
  const ctx = await sheetContext(ymOf(draft.bill.date || todayISO()))
  if (verb === 'smb') return goBack(id, draft, ctx)

  if (verb === 'sms') {
    if (a === 'x') {
      return notFood(id, draft)
    }
    if (a === 'c') {
      await closeDraft(id)
      await dropFromDrive(draft.driveId)
      await sendMessage(draft.sender.approvalChat, '🛑 Cancelled. Nothing was recorded.')
      return { toast: 'Cancelled.' }
    }
    if (a === 'n') {
      const added = await addNewSupplier(draft.bill.date || todayISO(), draft.bill.supplier, draft)
      if (!added) return { toast: 'Could not add the column. Try again.' }
      await advance({ ...draft, autoAdded: true }, id)
      return { toast: 'New supplier column added.' }
    }
    // Older buttons carry a place in the word-match list instead of a column.
    const target = a === 'o' ? OTHERS
      : a.startsWith('k') ? ctx.suppliers.find(s => `k${s.col}` === a)?.name
      : candidates(draft.bill.supplier, ctx.suppliers.map(s => s.name))[Number(a)]
    if (!target) return { toast: 'That choice has gone. Send the bill again.' }
    draft = await learn(id, draft, ctx, [{ kind: 'supplier', text: draft.bill.supplier, target }])
  } else {
    const line = draft.bill.lines[Number(a)]
    if (!line) return { toast: 'Unknown line.' }
    if (b === 'c') {
      await closeDraft(id)
      await dropFromDrive(draft.driveId)
      await sendMessage(draft.sender.approvalChat, '🛑 Cancelled. Nothing was recorded.')
      return { toast: 'Cancelled.' }
    }
    if (b === 'a') {
      return notFood(id, draft)
    }
    const target = b === 'x' ? NOT_STOCK : ctx.items.find(i => `r${i.row}` === b)?.name
    if (!target) return { toast: 'That choice has gone. Send the bill again.' }
    draft = await learn(id, draft, ctx, [{ kind: 'item', text: line.text, target }])
  }
  await advance(draft, id)
  return { toast: 'Saved. I will remember this.' }
}

// The owner adds a stock item the sheet doesn't have yet (Approvals page): a new row in
// the stock tab, the bill line remembered as that item, then the bill carries on.
export async function answerNewItem(id: number, index: number, item: { name: string; section: string; uom: string; price: number; volume: number | string }): Promise<{ toast: string }> {
  const row = await loadDraft(id)
  if (!row) return { toast: 'Already handled.' }
  const draft = row.payload as Draft
  const line = draft.bill.lines[index]
  if (!line) return { toast: 'Unknown line.' }
  const name = item.name.replace(/\s+/g, ' ').trim().toUpperCase()
  if (!name) return { toast: 'Type the item name.' }
  if (!item.section) return { toast: 'Pick a section.' }
  if (!Number.isFinite(item.price) || item.price < 0) return { toast: 'Type the price as a number.' }
  const ym = ymOf(draft.bill.date || todayISO())
  const ctx = await sheetContext(ym)
  const have = ctx.items.find(i => i.name.toUpperCase() === name)
  if (!have) await addItemRow(ym, { ...item, name })
  await advance(await learn(id, draft, ctx, [{ kind: 'item', text: line.text, target: have?.name ?? name }]), id)
  return { toast: have ? `${have.name} is already on the sheet. Line matched to it.` : `${name} added to the stock sheet (${item.section}). I will remember this.` }
}

// The bill's file: the cleaned copy in storage when there is one, else the Telegram file.
const draftBase64 = (d: Draft) => (d.storagePath ? scanBase64(d.storagePath) : d.fileId ? fileBase64(d.fileId) : Promise.resolve(null))

async function scanBase64(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from('vault').download(path)
  if (error || !data) return null
  return Buffer.from(await data.arrayBuffer()).toString('base64')
}

// Bills stay open this long for a question or an Approve (was 1–3 days; 12 November
// bills ran out quietly). The 9am brief lists what's still waiting.
const BILL_OPEN_H = 168

const isNewSupplier = (name: string, ctx: Context) =>
  Boolean(name) && !name.startsWith('No name') && normal(name).length >= 3 &&
  candidates(name, ctx.suppliers.map(s => s.name)).length === 0

// A new Purchase column for this supplier, remembered for the printed name, and the owner told.
async function addNewSupplier(date: string, printed: string, draft: Draft): Promise<boolean> {
  const res = await addSupplierColumn(ymOf(date), printed)
  if (!res?.name) return false
  await addAlias('supplier', printed, res.name).catch(e => console.error('[CFO] supplier alias failed:', e))
  if (res.added.length) {
    await sendMessage(draft.sender.approvalChat, `➕ <b>New supplier added:</b> ${esc(res.name)}\nIts own column is now in ${esc(res.added.join(', '))}, just before OTHERS.\n${aboutBill(draft)}`)
  }
  return true
}

export async function recordReceipt(p: any) {
  // Last guard: a card approved after its month was locked must not write.
  const locked = p.date ? await lockedReason(ymOf(p.date)) : null
  if (locked) throw new Error(`${locked}: not recorded. Give the paper bill to Eric.`)
  if (p.expenseOnly) return recordExpenseBill(p)
  // Saved to Drive on upload: the sheet just links to it. Older bills still send the photo.
  const base64 = p.driveLink ? null : p.storagePath ? await scanBase64(p.storagePath) : p.fileId ? await fileBase64(p.fileId) : null
  const res = await writeReceipt({
    key: p.key, date: p.date, supplier: p.supplier, printed: p.printed, invoice: p.invoice, total: p.total, lines: p.lines, sentBy: p.sentBy,
    photo: base64 ? { base64, mime: p.mime } : null, link: p.driveLink || undefined,
  })
  if (res.duplicate) return { kind: 'stock_duplicate', supplier: p.supplier, invoice: p.invoice }

  // The app's Stock and Suppliers pages read these. A monthly import of the workbook
  // replaces the month, and the sheet holds the same bill, so nothing is counted twice.
  const stockLines = (p.lines ?? []).filter((l: any) => l.item && l.item !== NOT_STOCK)
  const saved = await Promise.all([
    supabase.from('purchases').insert({ purchase_date: p.date, supplier: p.supplier, amount: Number(p.total) || 0 }),
    stockLines.length
      ? supabase.from('stock_daily').insert(stockLines.map((l: any) => ({ stock_date: p.date, item: l.item, qty: Number(l.qty) || 0, amount: Number(l.amount) || 0 })))
      : Promise.resolve({ error: null }),
  ])
  for (const s of saved) if (s.error) console.error('[CFO] app stock copy failed:', s.error.message)

  // The Others lines are an expense for the Management Report.
  const othersLines = (p.lines ?? []).filter((l: any) => l.item === NOT_STOCK)
  const allOthers = othersLines.length === (p.lines ?? []).length && Number(p.total) > 0
  // When the whole bill is Others the bill's own total counts (line amounts are sometimes misread).
  const othersAmount = allOthers ? Number(p.total) : othersLines.reduce((s: number, l: any) => s + (Number(l.amount) || 0), 0)
  if (othersAmount > 0) {
    const { error } = await supabase.from('records').insert({
      title: `${p.printed || p.supplier} — ${p.expense || 'Others'}`,
      status: 'filed', amount: Math.round(othersAmount * 100) / 100, category: 'cash_out', due_date: p.date || null,
      notes: `Others lines on stock bill ${p.invoice || ''}`.trim(),
      meta: { merchant: p.printed || p.supplier, expense: p.expense || undefined, source: 'stock-others', key: p.key },
    })
    if (error) console.error('[CFO] others expense failed:', error.message)
  }

  const owner = process.env.OWNER_CHAT_ID?.trim()
  // The price rise was small, or on the card the owner just said yes to: no second card.
  const prices: { item: string; old: number; price: number }[] = []
  const direct = p.auto || p.pricesShown
  if (direct && !p.keepPrice) {
    for (const s of (p.spikes ?? []) as Spike[]) {
      const res = await setPrice(ymOf(p.date), s.item, s.price).catch(e => { console.error('[CFO] price update failed:', s.item, e); return null })
      if (res) prices.push({ item: s.item, old: Number(res.old) || 0, price: s.price })
    }
  }
  for (const s of (direct ? [] : p.spikes ?? []) as Spike[]) {
    if (!owner) break
    const text =
      `🔺 <b>Price up: ${esc(s.item)}</b>\n` +
      `${esc(p.supplier)}, ${shown(p.date)}: ${s.base.toFixed(2)} → <b>${s.price.toFixed(2)}</b>${s.unit ? ` per ${esc(s.unit)}` : ''} (+${s.percent}%).\n` +
      (s.percent >= 200 ? `⚠️ ${Math.round(s.price / s.base)}× the old price: this is usually a carton price, not a price rise. Reject unless you're sure.\n` : '') +
      `Approve updates the price in the stock tab. Reject leaves it.`
    await proposeAndNotify({
      agentKey: 'stock-price',
      idempotencyKey: `stockprice:${p.key}:${s.item}`,
      payload: { text, ym: ymOf(p.date), item: s.item, price: s.price },
      chatId: owner,
      text,
      expiresInH: 168,
    })
  }
  // The scan is done: off Doc Center's waiting list (it was never a cost to accept there),
  // with the sheet's supplier name when the bill had none.
  if (p.scanDocId) {
    await supabase.from('documents').update({ status: 'filed' }).eq('id', p.scanDocId).eq('status', 'new')
    await supabase.from('documents').update({ merchant: p.supplier }).eq('id', p.scanDocId).is('merchant', null)
  }
  return { kind: 'stock_receipt', supplier: p.supplier, total: p.total, wrote: res.wrote, link: res.link, photoSaved: Boolean(res.link), prices }
}

// A bill that is all expense: one line on the Management Report. The stock sheet, COGS and
// the purchase totals never see it.
async function recordExpenseBill(p: any) {
  const { data: there, error: readError } = await supabase.from('records').select('id').eq('meta->>key', p.key).neq('status', 'reversed').limit(1)
  if (readError) throw new Error(readError.message)
  if (there?.length) return { kind: 'stock_duplicate', supplier: p.supplier, invoice: p.invoice }
  const { error } = await supabase.from('records').insert({
    title: `${p.printed || p.supplier} — ${p.expense || 'Others'}`,
    status: 'filed', amount: Math.round((Number(p.total) || 0) * 100) / 100, category: 'cash_out', due_date: p.date || null,
    notes: `Expense bill ${p.invoice || ''}`.trim(),
    meta: { merchant: p.printed || p.supplier, expense: p.expense || undefined, source: 'stock-others', key: p.key },
  })
  if (error) throw new Error(error.message)
  if (p.scanDocId) {
    await supabase.from('documents').update({ status: 'filed' }).eq('id', p.scanDocId).eq('status', 'new')
    await supabase.from('documents').update({ merchant: p.supplier }).eq('id', p.scanDocId).is('merchant', null)
  }
  return { kind: 'stock_receipt', supplier: p.supplier, total: p.total, wrote: 0, expense: p.expense || 'Others', link: p.driveLink ?? '', photoSaved: Boolean(p.driveLink) }
}

export async function changePrice(p: any) {
  const res = await setPrice(p.ym, p.item, p.price)
  return { kind: 'stock_price', item: p.item, from: res.old, to: p.price, tab: res.tab }
}

// ---------------------------------------------------------------- auto-recorded bills
export const AUTO_PRICE_JUMP_PCT = 50 // above this, an owner looks first
const PRICE_NEWS_PCT = 5 // above this, the owner is told

export type AutoBill = { id: number; supplier: string; total: number; invoice: string; date: string; items: number; sentBy: string; expense: string }

// Bills recorded without an Approve since `sinceIso`, still standing (not undone).
export async function autoRecorded(sinceIso: string): Promise<AutoBill[]> {
  const { data } = await supabase.from('agent_actions').select('id, payload, result')
    .eq('agent_key', 'stock-receipt').eq('status', 'executed').eq('payload->>auto', 'true').gte('decided_at', sinceIso).order('id')
  return (data ?? []).filter(r => r.result?.kind === 'stock_receipt' && !r.result?.removed).map(r => ({
    id: r.id, supplier: String(r.payload.printed || r.payload.supplier || ''), total: Number(r.payload.total) || 0,
    invoice: String(r.payload.invoice || ''), date: String(r.payload.date || ''), items: (r.payload.lines ?? []).length, sentBy: String(r.payload.sentBy || ''),
    expense: r.payload.expenseOnly ? String(r.payload.expense || 'Others') : '',
  }))
}

// Undo: take a recorded bill back out of the stock sheet, the app's copies and Drive.
export async function undoBill(id: number): Promise<string> {
  const { data: row } = await supabase.from('agent_actions').select('id, payload, result, status').eq('id', id).eq('agent_key', 'stock-receipt').maybeSingle()
  if (!row || row.status !== 'executed') return 'Not found.'
  if (row.result?.removed) return 'Already undone.'
  const p = row.payload ?? {}
  const res = p.expenseOnly ? { removed: true } : await removeReceipt(p.key)
  await dropAppCopies(p)
  await dropPriceCards(p.key, null)
  await restorePrices(p, row.result)
  await dropFromDrive(p.driveId)
  await supabase.from('agent_actions').update({ result: { ...row.result, removed: true, removedAt: new Date().toISOString() } }).eq('id', id)
  return `↩️ Undone: ${p.printed || p.supplier} ${rm(Number(p.total) || 0)}${res.removed ? '' : ' (it was not in the stock sheet)'}. Send the bill again if it needs recording.`
}

// The app's own copies of a recorded bill: its purchase, stock lines and Others expense.
async function dropAppCopies(p: any): Promise<void> {
  if (!p.expenseOnly) await dropStockCopies(p)
  await supabase.from('records').update({ status: 'reversed' }).eq('meta->>key', p.key).eq('meta->>source', 'stock-others').neq('status', 'reversed')
}
async function dropStockCopies(p: any): Promise<void> {
  const { data: buy } = await supabase.from('purchases').select('id').eq('purchase_date', p.date).eq('supplier', p.supplier).eq('amount', Number(p.total) || 0).limit(1)
  if (buy?.[0]) await supabase.from('purchases').delete().eq('id', buy[0].id)
  for (const l of (p.lines ?? []).filter((x: any) => x.item && x.item !== NOT_STOCK)) {
    const { data: sd } = await supabase.from('stock_daily').select('id').eq('stock_date', p.date).eq('item', l.item).eq('qty', Number(l.qty) || 0).limit(1)
    if (sd?.[0]) await supabase.from('stock_daily').delete().eq('id', sd[0].id)
  }
}

// ---------------------------------------------------------------- checking and fixing amounts
const money = (n: unknown) => (Number(n) || 0).toFixed(2)
// "2 TONG × RM28.05 = RM56.10, total RM56.10": what the bot read, for whoever checks it.
function readOut(bill: Bill): string {
  const lines = bill.lines.map(l => `${l.text}: ${l.qty ?? '?'}${l.unit ? ` ${l.unit}` : ''} × RM${l.price != null ? money(l.price) : '?'} = RM${l.amount != null ? money(l.amount) : '?'}`)
  return `${lines.join('; ')}. Total RM${money(bill.total)}`
}

export type AmountLine = { qty: number | null; price: number | null; amount: number | null }
const round2 = (n: number) => Math.round(n * 100) / 100
const cleanNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 && n < 1_000_000 ? round2(n) : null
}
const sameNum = (a: unknown, b: unknown) => (a == null && b == null) || (a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.005)

// Staff (or an owner) checked a handwritten bill's numbers on the Scan page. With no
// edits they were right; with edits the typed numbers replace the read ones, and the bill
// goes to the owner's Approve card instead of straight in.
export async function confirmAmounts(id: number, edit: { lines: AmountLine[]; total: number } | null, by: string): Promise<Outcome> {
  const row = await loadDraft(id)
  if (!row || row.agent_key !== 'stock-draft') return out('error', 'This bill was already handled.')
  const draft = row.payload as Draft
  if (!draft.amountAsk || draft.amountOk) return out('waiting', 'Already checked.')
  const bill = draft.bill
  if (edit) {
    if (edit.lines.length !== bill.lines.length) return out('error', 'The bill changed. Refresh the page and try again.')
    const total = cleanNum(edit.total)
    if (!total) return out('error', 'Type the bill total.')
    const was = bill.total
    let changed = !sameNum(total, bill.total)
    bill.lines = bill.lines.map((l, i) => {
      const e = edit.lines[i]
      const next = { ...l, qty: cleanNum(e.qty), price: cleanNum(e.price), amount: cleanNum(e.amount) }
      if (!sameNum(next.qty, l.qty) || !sameNum(next.price, l.price) || !sameNum(next.amount, l.amount)) changed = true
      return next
    })
    bill.total = total
    if (changed) {
      draft.amountEdited = true
      draft.amountWas = was
    }
  }
  draft.amountOk = true
  draft.amountBy = by
  await supabase.from('agent_actions').update({ payload: draft }).eq('id', id).eq('status', 'proposed')
  if (draft.scanDocId) await supabase.from('documents').update({ amount: bill.total }).eq('id', draft.scanDocId)
  const result = await advance(draft, id)
  if (draft.scanDocId) {
    await supabase.from('documents').update({
      scan_state: result.state, scan_note: result.text,
      ...(result.state === 'duplicate' ? { status: 'rejected', note: result.text } : {}),
    }).eq('id', draft.scanDocId)
  }
  return result
}

// A recorded bill with a wrong amount: whoever sent it asks, an owner approves (an owner's
// own fix goes straight in). The fix takes the old numbers out of the stock sheet and the
// app, then writes the right ones under the same bill, photo and Drive file.
export async function proposeFix(args: { receiptId: number; lines: AmountLine[]; total: number; reason: string; by: string; owner: boolean }): Promise<{ ok: boolean; message: string }> {
  const { data: row } = await supabase.from('agent_actions').select('id, status, payload, result').eq('id', args.receiptId).eq('agent_key', 'stock-receipt').maybeSingle()
  if (!row || row.status !== 'executed' || row.result?.kind !== 'stock_receipt' || row.result?.removed) return { ok: false, message: 'This bill is not recorded any more, so there is nothing to fix.' }
  const p = row.payload ?? {}
  const locked = p.date ? await lockedReason(ymOf(p.date)) : null
  if (locked) return { ok: false, message: `${locked}. Tell Eric the right amount instead.` }
  const old: any[] = p.lines ?? []
  if (args.lines.length !== old.length) return { ok: false, message: 'The bill changed. Refresh the page and try again.' }
  const total = cleanNum(args.total)
  if (!total) return { ok: false, message: 'Type the right bill total.' }
  const reason = args.reason.trim().slice(0, 300)
  if (!reason) return { ok: false, message: 'Say why it is wrong (e.g. "bill says RM56").' }
  const lines = old.map((l, i) => ({ ...l, qty: cleanNum(args.lines[i].qty), price: cleanNum(args.lines[i].price), amount: cleanNum(args.lines[i].amount) }))
  const changed = !sameNum(total, p.total) || lines.some((l, i) => !sameNum(l.qty, old[i].qty) || !sameNum(l.price, old[i].price) || !sameNum(l.amount, old[i].amount))
  if (!changed) return { ok: false, message: 'Nothing changed.' }
  const { data: open } = await supabase.from('agent_actions').select('id').eq('agent_key', 'stock-fix').eq('status', 'proposed')
    .eq('payload->>receiptId', String(args.receiptId)).gt('expires_at', new Date().toISOString()).limit(1)
  if (open?.length) return { ok: false, message: 'A fix for this bill is already waiting for the owner.' }

  const name = p.printed || p.supplier
  const lineText = (l: any) => `${l.qty ?? '?'} × RM${l.price != null ? money(l.price) : '?'} = RM${l.amount != null ? money(l.amount) : '?'}`
  const text = [
    `✏️ <b>Fix bill amount</b> · asked by ${esc(args.by)}`,
    `${esc(name)} · ${p.date ? shown(p.date) : 'no date'} · ${esc(p.invoice || 'no invoice no.')} · sent by ${esc(p.sentBy || 'staff')}`,
    `Was <b>${rm(Number(p.total) || 0)}</b> → now <b>${rm(total)}</b>`,
    ...lines.map((l, i) => `• ${esc(l.item && l.item !== NOT_STOCK ? l.item : l.text)}: ${lineText(old[i])} → <b>${lineText(l)}</b>`),
    `Why: ${esc(reason)}`,
    p.driveLink ? `📷 <a href="${p.driveLink}">Bill photo</a>` : '',
    '',
    'Approve changes the stock sheet, the app and the P&L to the new numbers.',
  ].filter(x => x !== '').join('\n')
  const payload = { text, receiptId: args.receiptId, scanDocId: p.scanDocId, from: Number(p.total) || 0, to: total, lines, reason, by: args.by }

  if (args.owner) {
    const done = await runAutopilot('stock-fix', { ...payload, idempotencyKey: `stockfix:${args.receiptId}:${randomUUID()}` })
    return done ? { ok: true, message: `Fixed: ${name} is now ${rm(total)} in the stock sheet and the app.` } : { ok: false, message: 'Could not fix it. The stock sheet may be busy, try again.' }
  }
  const owner = process.env.OWNER_CHAT_ID?.trim()
  if (!owner) return { ok: false, message: 'No owner chat is set up.' }
  const sent = await proposeAndNotify({ agentKey: 'stock-fix', idempotencyKey: `stockfix:${args.receiptId}:${randomUUID()}`, payload, chatId: owner, text, expiresInH: BILL_OPEN_H })
  return sent ? { ok: true, message: `Sent to the owner: ${rm(Number(p.total) || 0)} → ${rm(total)}. It changes once they approve.` } : { ok: false, message: 'Could not send it to the owner. Try again.' }
}

// Executor for an approved fix.
export async function fixBill(f: any) {
  const { data: row } = await supabase.from('agent_actions').select('id, status, payload, result').eq('id', f.receiptId).eq('agent_key', 'stock-receipt').maybeSingle()
  if (!row || row.status !== 'executed' || row.result?.removed) throw new Error('That bill is not recorded any more.')
  const p = row.payload ?? {}
  const locked = p.date ? await lockedReason(ymOf(p.date)) : null
  if (locked) throw new Error(`${locked}: not changed. Give the paper bill to Eric.`)
  if (!p.expenseOnly) await removeReceipt(p.key)
  await dropAppCopies(p)
  const next = { ...p, lines: f.lines, total: f.to, spikes: [] }
  const res = await recordReceipt(next)
  if (res.kind !== 'stock_receipt') throw new Error('The stock sheet still had the old bill. Nothing changed.')
  const fixes = [...(p.fixes ?? []), { from: f.from, to: f.to, by: f.by, reason: f.reason, at: new Date().toISOString(), oldLines: p.lines }]
  await supabase.from('agent_actions').update({ payload: { ...next, spikes: p.spikes ?? [], fixes } }).eq('id', row.id)
  if (p.scanDocId) await supabase.from('documents').update({ amount: f.to }).eq('id', p.scanDocId)
  return { kind: 'stock_fixed', supplier: p.printed || p.supplier, from: f.from, to: f.to }
}
