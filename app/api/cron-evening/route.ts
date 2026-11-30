import { sendMessage } from '@/lib/telegram'
import { DAY_NAMES, pastBills, usualOrders } from '@/lib/habits'
import { todayISO } from '@/lib/records'
import { FIRST_COUNT, finalQty, lastDayOf, loadCount, monthLabel } from '@/lib/stock-count'

// 8pm MYT (12:00 UTC): tomorrow's usual orders, to the team group (TELEGRAM_TEAM_CHAT_IDS,
// the Mama Lek Admin group), or the owner when no group is set. A supplier counts when
// their bills came on that weekday 2+ times in the last 8 weeks (lib/habits.ts).
// Nothing is ordered: the message says what's usual and links to the Order button.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const APP = 'https://cashflowos-mamalek-blush.vercel.app'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return new Response('forbidden', { status: 401 })

  const today = todayISO()
  const count = new URL(req.url).searchParams.get('count')
  if (count) return countReminder(count, today)
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
  const dow = tomorrow.getUTCDay()
  const due = usualOrders(await pastBills(), today).filter(u => u.days.includes(dow) && u.items.length)
  if (!due.length) return Response.json({ ok: true, sent: 0, due: 0 })

  const blocks = due.map(u => `<b>${esc(u.supplier)}</b>\n${u.items.slice(0, 10).map(i => `• ${esc(i.item)}: ${i.qty}${i.unit ? ` ${esc(i.unit)}` : ''}`).join('\n')}`)
  const text = `🧺 <b>Tomorrow (${DAY_NAMES[dow]}) is usually order day for ${due.length} supplier${due.length > 1 ? 's' : ''}</b>\n\n${blocks.join('\n\n')}\n\n` +
    `Check stock first. Open Suppliers → Order: the usual quantities are filled in, change them and send.\n${APP}/suppliers`

  const sends = await Promise.allSettled(teamChats().map(id => sendMessage(id, text)))
  return Response.json({ ok: true, due: due.length, sent: sends.filter(r => r.status === 'fulfilled').length })
}

function teamChats(): string[] {
  const groups = (process.env.TELEGRAM_TEAM_CHAT_IDS || '').split(',').map(s => s.trim()).filter(s => /^-\d+$/.test(s))
  return groups.length ? groups : [process.env.OWNER_CHAT_ID?.trim()].filter(Boolean) as string[]
}

// Month-end stock count, last day of the month only (vercel.json runs it on the 28th-31st):
//   ?count=team  9pm  → the team group: the count is open, who counts which section
//   ?count=owner 11pm → the owner: what's still uncounted, or "ready to approve"
async function countReminder(kind: string, today: string) {
  const month = today.slice(0, 7)
  if (today !== lastDayOf(month) || month < FIRST_COUNT) return Response.json({ ok: true, skipped: 'not count day' })
  const data = await loadCount(month)
  if (data.closed) return Response.json({ ok: true, skipped: 'approved' })
  const who = (s: string) => (data.owners[s] ?? []).map(o => o.name).join(', ') || 'anyone'
  let text: string
  let to: string[]
  if (kind === 'team') {
    const split = Object.keys(data.owners).length > 0
    text = `📦 <b>Month-end stock count tonight (${esc(monthLabel(month))})</b>\n\nAfter closing, open <b>Stock count</b> in the app and ` +
      (split ? `count your sections:\n${data.sections.map(s => `• ${esc(s)}: ${esc(who(s))}`).join('\n')}` : `count every section together (${data.rows.filter(r => !r.optional).length} items). Split the shelves between you; the app shows what's done.`) +
      `\n\nType what is on the shelf now. Half a pack = 0.5. It saves as you go.\n${APP}/count`
    to = teamChats()
  } else {
    const missing = data.rows.filter(r => finalQty(r) == null)
    const flagged = data.rows.filter(r => r.flag).length
    const left = data.sections.map(s => ({ s, n: missing.filter(r => r.section === s).length })).filter(x => x.n)
    text = missing.length
      ? `📦 <b>Stock count: ${missing.length} item${missing.length > 1 ? 's' : ''} still not counted</b>\n` +
        left.map(x => `• ${esc(x.s)}: ${x.n} left (${esc(who(x.s))})`).join('\n') + `\n${APP}/count`
      : `📦 <b>Stock count is complete.</b>${flagged ? ` ${flagged} item${flagged > 1 ? 's are' : ' is'} flagged.` : ''} Check and approve:\n${APP}/count`
    to = [process.env.OWNER_CHAT_ID?.trim()].filter(Boolean) as string[]
  }
  const sends = await Promise.allSettled(to.map(id => sendMessage(id, text)))
  return Response.json({ ok: true, kind, sent: sends.filter(r => r.status === 'fulfilled').length })
}
