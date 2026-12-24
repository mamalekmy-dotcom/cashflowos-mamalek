import 'server-only'
import { supabase } from './supabase'
import { sendMessage } from './telegram'
import { monthCheck, stockConfigured } from './stock-sheet'

// Three guards so every supplier bill ends up in the stock sheet exactly once (Eric, 1 Dec 2026):
//  1. Locked months: November 2026 is keyed by hand, and a month whose closing count is
//     approved is final. A bill dated in one is refused, so it can't double up or change COGS.
//  2. Not recorded yet: every morning, bills still waiting on a question or an Approve,
//     and any that ran out of time, so none disappear quietly.
//  3. Match check: every morning, the app's recorded bills vs the sheet's Receipt Log vs the
//     Purchase tab total for the month.

export const MANUAL_MONTHS = ['2026-11'] // keyed by hand by Eric
const MONTH = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const rm = (n: number) => `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Why a bill dated in this month can't be recorded, or null when it can.
export async function lockedReason(ym: string): Promise<string | null> {
  if (!/^\d{4}-\d{2}$/.test(ym)) return null
  if (MANUAL_MONTHS.includes(ym)) return `${MONTH(ym)} is keyed by hand`
  const { data } = await supabase.from('stock_closed').select('month').eq('month', ym).maybeSingle()
  return data ? `${MONTH(ym)} is closed (its stock count is approved)` : null
}

type Waiting = { id: number; kind: string; what: string; sent: string; expires: string; expired: boolean }

async function waitingBills(): Promise<Waiting[]> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const { data } = await supabase.from('agent_actions').select('id, agent_key, payload, proposed_at, expires_at')
    .in('agent_key', ['stock-draft', 'stock-receipt']).eq('status', 'proposed').gte('expires_at', weekAgo).order('proposed_at')
  const now = Date.now()
  return ((data ?? []) as any[]).map(r => {
    const b = r.agent_key === 'stock-draft' ? r.payload?.bill ?? {} : r.payload ?? {}
    const who = b.printed || b.supplier || 'Bill'
    return {
      id: r.id, kind: r.agent_key === 'stock-draft' ? 'question not answered' : 'waiting for Approve',
      what: `${who} ${b.date ?? ''} ${b.invoice ? `#${b.invoice} ` : ''}${rm(Number(b.total) || 0)}`.replace(/\s+/g, ' ').trim(),
      sent: String(r.proposed_at).slice(0, 10), expires: String(r.expires_at).slice(0, 10), expired: Date.parse(r.expires_at) <= now,
    }
  })
}

// The 9am list. Silent when nothing is waiting.
export async function notRecordedBrief(chatId: string): Promise<number> {
  const list = await waitingBills()
  if (!list.length) return 0
  const open = list.filter(w => !w.expired)
  const gone = list.filter(w => w.expired)
  const soon = (w: Waiting) => Date.parse(`${w.expires}T00:00:00Z`) - Date.now() < 2 * 86_400_000
  const lines = [
    `🧾 <b>Bills not recorded yet (${list.length})</b>`,
    ...open.map(w => `• ${esc(w.what)}: ${w.kind}, sent ${w.sent}${soon(w) ? ` · <b>expires ${w.expires}</b>` : ''}`),
    ...(gone.length ? ['', `⛔ <b>Ran out of time, NOT in the sheet (${gone.length})</b>. Send these bills again:`, ...gone.map(w => `• ${esc(w.what)} (sent ${w.sent})`)] : []),
    '',
    'Answer them in Telegram or the app: Approvals.',
  ]
  await sendMessage(chatId, lines.join('\n'))
  return list.length
}

// The match check for one month. Returns the message (✅ or ⚠️).
export async function matchCheckText(ym: string): Promise<string> {
  const [sheet, { data }] = await Promise.all([
    monthCheck(ym),
    supabase.from('agent_actions').select('id, payload, result').eq('agent_key', 'stock-receipt').eq('status', 'executed')
      .gte('payload->>date', `${ym}-01`).lte('payload->>date', `${ym}-31`),
  ])
  const app = new Map<string, { total: number; who: string; date: string }>()
  for (const a of (data ?? []) as any[]) {
    if (a.result?.kind !== 'stock_receipt' || a.result?.removed) continue
    if (a.payload?.expenseOnly) continue // not in the sheet on purpose: Management Report only
    app.set(String(a.payload.key), { total: Number(a.payload.total) || 0, who: a.payload.printed || a.payload.supplier, date: a.payload.date })
  }
  const log = new Map(sheet.bills.map(b => [b.key, b]))
  const problems: string[] = []
  for (const [k, a] of app) {
    const l = log.get(k)
    if (!l) problems.push(`In the app but NOT in the sheet: ${esc(a.who)} ${a.date} ${rm(a.total)}`)
    else if (Math.abs(l.total - a.total) > 0.009) problems.push(`Amount differs: ${esc(a.who)} ${a.date}: app ${rm(a.total)}, sheet ${rm(l.total)}`)
  }
  for (const [k, l] of log) if (!app.has(k)) problems.push(`In the sheet log but not the app: ${esc(l.supplier)} ${l.date} ${rm(l.total)}`)
  const appSum = Math.round([...app.values()].reduce((s, a) => s + a.total, 0) * 100) / 100
  if (Math.abs(sheet.purchaseTotal - appSum) > 0.009) {
    const diff = Math.round((sheet.purchaseTotal - appSum) * 100) / 100
    problems.push(`Purchase tab total ${rm(sheet.purchaseTotal)} vs bills ${rm(appSum)} (${diff > 0 ? '+' : ''}${rm(diff)}): typed by hand or edited in the sheet?`)
  }
  const head = `${MONTH(ym)}: ${app.size} bill${app.size === 1 ? '' : 's'}, ${rm(appSum)}`
  return problems.length
    ? `⚠️ <b>Bills check: ${head}</b>\n${problems.slice(0, 12).map(p => `• ${p}`).join('\n')}${problems.length > 12 ? `\n…and ${problems.length - 12} more` : ''}`
    : `✅ <b>Bills check: ${head}</b>. App, Receipt Log and Purchase tab all match.`
}

// The whole 9am bills section: what's waiting, then the match check (this month, and last
// month during its first week unless last month is keyed by hand).
export async function morningBillCheck(today: string, chatId: string): Promise<void> {
  await notRecordedBrief(chatId).catch(e => console.error('[CFO] not-recorded brief failed:', e))
  if (!stockConfigured()) return
  const ym = today.slice(0, 7)
  const [y, m] = ym.split('-').map(Number)
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  const months = Number(today.slice(8, 10)) <= 7 && !MANUAL_MONTHS.includes(prev) ? [prev, ym] : [ym]
  for (const mo of months) {
    const text = await matchCheckText(mo).catch(e => `⚠️ Bills check for ${MONTH(mo)} couldn't run: ${esc(String(e?.message || e))}`)
    await sendMessage(chatId, text)
  }
}
