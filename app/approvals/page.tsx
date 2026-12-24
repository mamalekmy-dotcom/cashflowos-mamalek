import { supabase, supabaseConfigured } from '@/lib/supabase'
import { rm, todayISO } from '@/lib/records'
import { getCurrentUser } from '@/lib/auth'
import Empty from '@/app/_components/Empty'
import ApproveButtons from '@/app/_components/ApproveButtons'
import { draftQuestions } from '@/lib/draft-question'
import DraftAnswer from './DraftAnswer'
import NotFood from './NotFood'
import ViewBill from './ViewBill'
import CountAnswer from './CountAnswer'
import FixNumbers from './FixNumbers'
import TapTwice from './TapTwice'
import { NOT_STOCK, askText, unitWord, type CountAsk, type Spike } from '@/lib/stock-logic'
import { categories } from '@/lib/expenses'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // an answer can ask the stock sheet and the AI for the next question

// One waiting proposal.
type Pending = {
  id: number
  agent_key: string
  payload: any
  proposed_at: string
  expires_at: string
  expired: boolean
}

// One line in the audit feed.
type HistItem = { when: string; agent: string; outcome: string; note: string }

// Turn a proposal's immutable payload into one calm human line.
const plain = (t: string) => t.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const when = (iso: string) => new Date(iso).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit' })

const day = (iso?: string) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'no date')

function describePayload(p: any): string {
  if (!p || typeof p !== 'object') return 'A proposed action.'
  // A bill still waiting for a supplier, item or category answer on Telegram.
  if (p.bill) return [p.bill.supplier, p.bill.date, p.bill.total != null ? rm(Number(p.bill.total)) : null, p.bill.invoice].filter(Boolean).join(' · ')
  if (p.note) return plain(String(p.note))
  const bits: string[] = []
  if (p.merchant) bits.push(String(p.merchant))
  if (p.amount != null && Number(p.amount) > 0) bits.push(rm(Number(p.amount)))
  if (p.category) bits.push(String(p.category))
  if (p.text) return plain(String(p.text))
  return bits.length ? bits.join(' · ') : 'A proposed action.'
}

// A check in plain words. Older cards only have it inside their Telegram text.
function checksOf(p: any): string[] {
  const raw: string[] = p?.checks ?? plain(String(p?.text ?? '')).split('\n').filter(l => l.startsWith('⚠️')).map(l => l.replace(/^⚠️\s*/, ''))
  return raw.map(c => {
    const sum = c.match(/^lines add to (?:RM )?([\d.,]+), bill says (?:RM )?([\d.,]+)$/)
    if (sum) return `The lines add to RM ${sum[1]} but the total says RM ${sum[2]}.`
    if (c.startsWith('unclear line: ')) return `Couldn't read the quantity or price of: ${c.slice(14)}.`
    if (c.startsWith('handwritten')) return 'Handwritten: check the numbers against the photo.'
    return c.charAt(0).toUpperCase() + c.slice(1) + (/[.?!]$/.test(c) ? '' : '.')
  })
}
const up = (s: Spike) => `${s.item}: RM ${s.base.toFixed(2)} → RM ${s.price.toFixed(2)}${s.unit ? ` per ${s.unit}` : ''}, up ${s.percent}%`

// Map any status/outcome word to one of the .pill colour classes in globals.css.
function pill(word: string): string {
  const w = (word || '').toLowerCase()
  if (['executed', 'ok', 'done', 'approved'].includes(w)) return 'executed'
  if (['rejected', 'failed', 'expired'].includes(w)) return w
  if (w === 'undone') return 'nurture'
  if (w === 'escalated') return 'pending'
  return 'open'
}

async function getPending(): Promise<Pending[]> {
  if (!supabaseConfigured) return []
  const { data, error } = await supabase
    .from('agent_actions')
    .select('id, agent_key, payload, proposed_at, expires_at')
    .eq('status', 'proposed')
    .order('proposed_at', { ascending: false })
  if (error) {
    console.error('[CFO] could not read proposals:', error.message)
    return []
  }
  const now = Date.now()
  // Lazily show expired ones (no sweeper cron) — the claim would refuse them anyway.
  return (data ?? []).map(r => ({ ...r, expired: new Date(r.expires_at).getTime() <= now })) as Pending[]
}

async function getHistory(): Promise<HistItem[]> {
  if (!supabaseConfigured) return []
  const [runsRes, actionsRes] = await Promise.all([
    supabase
      .from('agent_runs')
      .select('agent_key, outcome, finished_at, started_at, detail')
      .order('started_at', { ascending: false })
      .limit(40),
    supabase
      .from('agent_actions')
      .select('agent_key, status, payload, decided_at, executed_at, proposed_at')
      .neq('status', 'proposed')
      .order('proposed_at', { ascending: false })
      .limit(40),
  ])

  const items: HistItem[] = []
  for (const r of runsRes.data ?? []) {
    items.push({
      when: r.finished_at || r.started_at,
      agent: r.agent_key,
      outcome: r.outcome || 'ran',
      note: (r.detail && (r.detail.title || r.detail.reversal_record_id != null))
        ? (r.detail.title || `reversal record #${r.detail.reversal_record_id}`)
        : 'agent run',
    })
  }
  for (const a of actionsRes.data ?? []) {
    items.push({
      when: a.decided_at || a.executed_at || a.proposed_at,
      agent: a.agent_key,
      outcome: a.status,
      note: describePayload(a.payload),
    })
  }
  // Newest first; keep it to a readable feed.
  return items
    .filter(i => i.when)
    .sort((x, y) => new Date(y.when).getTime() - new Date(x.when).getTime())
    .slice(0, 30)
}

const RECENT_DAYS = 3
const photoOf = (p: any): string | undefined => p?.storagePath || p?.storage_path || undefined

export default async function Approvals() {
  const [allPending, allHistory, user] = await Promise.all([getPending(), getHistory(), getCurrentUser()])
  // Managers see bills only; owners see everything.
  const billsOnly = user?.role !== 'owner'
  const pending = billsOnly ? allPending.filter(p => p.agent_key.startsWith('stock')) : allPending
  const history = billsOnly ? allHistory.filter(h => String(h.agent ?? '').startsWith('stock')) : allHistory
  const yes = pending.filter(p => !p.expired && p.agent_key !== 'stock-draft')
  const asking = pending.filter(p => !p.expired && p.agent_key === 'stock-draft')
  const expired = pending.filter(p => p.expired)
  const questions = await draftQuestions(asking).catch(e => {
    console.error('[CFO] could not work out bill questions:', e)
    return new Map()
  })
  // Bills recorded in the last few days, so one approved by mistake can still be moved.
  const { data: doneRows } = supabaseConfigured
    ? await supabase.from('agent_actions').select('id, payload, result, decided_at').eq('agent_key', 'stock-receipt').eq('status', 'executed')
      .gte('decided_at', new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString()).order('decided_at', { ascending: false }).limit(60)
    : { data: [] }
  const recent = (doneRows ?? []).filter(r => r.result?.kind === 'stock_receipt' && !r.result?.removed)
  const lines = recent.length || yes.some(p => p.agent_key === 'stock-receipt') ? (await categories()).map(c => c.name) : []
  // Photos are private, so each link only lasts an hour.
  const paths = [...new Set([...yes, ...asking, ...recent].map(p => photoOf(p.payload)).filter((x): x is string => Boolean(x)))]
  const { data: signed } = paths.length ? await supabase.storage.from('vault').createSignedUrls(paths, 3600) : { data: [] }
  const view = (p: { payload: any }, name: string, thumb = false) => {
    const url = signed?.find(s => s.path === photoOf(p.payload))?.signedUrl
    const pdf = String(p.payload?.mime ?? '').includes('pdf')
    return <ViewBill thumb={thumb} src={url && !pdf ? url : undefined} link={(pdf ? url : undefined) ?? p.payload?.driveLink ?? undefined} name={name} />
  }
  // A possible duplicate shows both photos, NEW and EARLIER, side by side.
  const sign = async (path?: string) => (path ? (await supabase.storage.from('vault').createSignedUrl(path, 3600)).data?.signedUrl : undefined)
  const dupPics = new Map<number, { mine?: string; theirs?: string; link?: string }>()
  await Promise.all(asking.filter(p => p.payload?.dupTwin && !p.payload?.dupOk).map(async p => {
    dupPics.set(p.id, { mine: await sign(p.payload.storagePath), theirs: await sign(p.payload.dupTwin.storagePath), link: p.payload.dupTwin.driveLink })
  }))

  const bills = yes.filter(p => p.agent_key === 'stock-receipt')
  const prices = yes.filter(p => p.agent_key === 'stock-price')
  const rest = yes.filter(p => p.agent_key !== 'stock-receipt' && p.agent_key !== 'stock-price')
  const waiting = yes.length + asking.length
  const today = todayISO()
  // A bill whose lines are all non-stock is an expense too, even if filed before 25 Dec 2026.
  const goes = (p: any) => {
    const items = (p.lines ?? []) as { item?: string }[]
    const other = items.filter(l => l.item === NOT_STOCK).length
    if (p.expenseOnly || (other && other === items.length)) return `to ${p.expense || 'Others'}`
    return other ? `to food cost, the rest to ${p.expense || 'Others'}` : 'to food cost'
  }

  // One bill that needs a person: what's wrong in plain words, one main button, and the
  // less-used choices behind "Something wrong?".
  const billCard = (p: Pending) => {
    const b = p.payload
    const name = b.printed || b.supplier || 'Bill'
    const ask = b.expenseOnly ? undefined : (b.asks as CountAsk[] | undefined)?.[0]
    const checks = checksOf(b)
    const spikes = (b.spikes ?? []) as Spike[]
    const big = Boolean(b.pricesShown && (b.bigJump ?? []).length)
    return (
      <div className="agent-card ask-card" key={p.id}>
        <div className="ask-top">
          {view(p, name, true)}
          <div className="ask-main">
            <p className="ask-shop">{name}</p>
            <p className="ask-total">{rm(Number(b.total) || 0)}</p>
            <p className="ac-role">{day(b.date)}{b.sentBy ? `, sent by ${b.sentBy}` : ''} · goes {goes(b)}</p>
          </div>
        </div>
        {ask ? <p className="ask-q">{askText(ask)}</p> : null}
        {!ask && checks.length ? <ul className="ask-list warn">{checks.map(c => <li key={c}>{c}</li>)}</ul> : null}
        {!ask && spikes.length ? <ul className="ask-list">{spikes.map(s => <li key={s.item}>{up(s)}</li>)}</ul> : null}
        {ask
          ? <CountAnswer key={`${p.id}-${ask.index}-${ask.kind}`} id={p.id} index={ask.index} unit={unitWord(ask.unit)} guesses={ask.guesses} keep={ask.kind === 'jump' ? `${ask.qty}${ask.unit ? ` ${unitWord(ask.unit)}` : ''} is right, the price went up` : undefined} />
          : <ApproveButtons id={p.id} no={null} yes={b.expenseOnly ? `${checks.length ? 'Numbers are right, file' : 'File'} to ${b.expense || 'Others'}` : big ? 'Record and use the new price' : checks.length ? 'Numbers are right, record it' : 'Record as food'} keep={big ? 'Record, keep the old price' : undefined} />}
        <details className="ask-more">
          <summary>Something wrong?</summary>
          <NotFood id={p.id} categories={lines} usual={b.expenseOnly ? undefined : b.expense} label={b.expenseOnly ? 'Move to another expense' : 'Whole bill is not food. Move to'} />
          <details>
            <summary>Fix the numbers</summary>
            <FixNumbers id={p.id} date={b.date || ''} total={b.total ?? null} today={today}
              rows={(b.lines ?? []).map((l: any) => ({ text: l.item && l.item !== NOT_STOCK ? l.item : l.text || 'Item', qty: l.qty ?? null, unit: l.unit || '', price: l.price ?? null, amount: l.amount ?? null }))} />
          </details>
          <TapTwice id={p.id} what="reject" />
        </details>
      </div>
    )
  }

  return (
    <>
      <h1 className="ph">Approvals</h1>
      <p className="cap">Good bills record themselves. Only the ones with a real question wait for you.</p>

      {/* ---- Done without you: look, undo or move ---- */}
      {recent.length ? (
        <details className="agent-card done-card">
          <summary>
            <b>{recent.length} bill{recent.length > 1 ? 's' : ''} recorded in the last {RECENT_DAYS} days</b>
            <span className="ac-role">{rm(recent.reduce((s, r) => s + (Number(r.payload.total) || 0), 0))} · tap to view, move or undo</span>
          </summary>
          {recent.map(r => {
            const name = r.payload.printed || r.payload.supplier || 'Bill'
            const higher = ((r.payload.spikes ?? []) as Spike[]).filter(s => s.percent > 5)
            return (
              <div className="done-row" key={r.id}>
                <p className="ask-shop">{name} <span>{rm(Number(r.payload.total) || 0)}</span></p>
                <p className="ac-role">{day(r.payload.date)} · {goes(r.payload)}{r.payload.auto ? '' : ' · an owner said yes'}</p>
                {higher.length ? <ul className="ask-list">{higher.map(s => <li key={s.item}>{up(s)}</li>)}</ul> : null}
                <div className="btnrow wrap">
                  {view(r, name)}
                  <TapTwice id={r.id} what="undo" />
                </div>
                <NotFood id={r.id} categories={lines} label={r.payload.expenseOnly ? 'Move to another expense' : 'Not food? Move to'} />
              </div>
            )
          })}
        </details>
      ) : null}

      <p className="rowlabel">{waiting ? `${waiting} need${waiting > 1 ? '' : 's'} your answer` : 'Your answer'}</p>
      {!supabaseConfigured ? <Empty /> : !waiting ? <div className="empty">Nothing needs you right now.</div> : null}

      {bills.map(billCard)}

      {/* ---- Bills stuck on a question, also asked in Telegram ---- */}
      {asking.map(p => {
        const q = questions.get(p.id)
        const pics = dupPics.get(p.id)
        const b = p.payload?.bill ?? {}
        return (
          <div className="agent-card ask-card" key={p.id}>
            <div className="ask-top">
              {pics ? null : view(p, b.supplier || 'bill', true)}
              <div className="ask-main">
                <p className="ask-shop">{b.supplier || 'Shop name not readable'}</p>
                <p className="ask-total">{b.total != null ? rm(Number(b.total)) : 'No total'}</p>
                <p className="ac-role">{day(b.date)}{p.payload?.sender?.name ? `, sent by ${p.payload.sender.name}` : ''}{q?.kind === 'duplicate' ? ' · possible duplicate' : ''}</p>
              </div>
            </div>
            {pics ? (
              <div className="twin-card wait" style={{ marginTop: 8 }}>
                <div className="twin-pics">
                  <figure>{pics.mine ? <a href={pics.mine} target="_blank" rel="noreferrer"><img src={pics.mine} alt="New bill" /></a> : <span className="scan-pdf">No photo</span>}<figcaption>NEW</figcaption></figure>
                  <figure>{pics.theirs ? <a href={pics.theirs} target="_blank" rel="noreferrer"><img src={pics.theirs} alt="Earlier bill" /></a> : pics.link ? <a className="scan-pdf" href={pics.link} target="_blank" rel="noreferrer">Open</a> : <span className="scan-pdf">No photo</span>}<figcaption>EARLIER</figcaption></figure>
                </div>
              </div>
            ) : null}
            {q ? <DraftAnswer id={p.id} ask={q.ask} choices={q.choices} newItem={q.newItem} /> : <p className="ac-lastrun">Could not read the stock sheet just now. Refresh to try again.</p>}
          </div>
        )
      })}

      {/* ---- Price rises from before 25 Dec 2026 ---- */}
      {prices.map(p => (
        <div className="agent-card ask-card" key={p.id}>
          <p className="ask-shop">New price for {p.payload?.item ?? 'an item'}?</p>
          <p className="ac-role">{plain(String(p.payload?.text ?? '')).split('\n').slice(1).filter(l => !l.startsWith('Approve updates')).join(' ')}</p>
          <div style={{ marginTop: 12 }}><ApproveButtons id={p.id} yes="Use the new price" no="Keep the old price" /></div>
        </div>
      ))}

      {/* ---- Everything else a robot wants to do ---- */}
      {rest.map(p => (
        <div className="agent-card ask-card" key={p.id}>
          <p className="ask-shop">{describePayload(p.payload)}</p>
          <p className="ac-role">Sent {when(p.proposed_at)} · waits until {when(p.expires_at)}</p>
          <div className="btnrow" style={{ margin: '8px 0' }}>{view(p, p.payload?.merchant || 'bill')}</div>
          <ApproveButtons id={p.id} />
        </div>
      ))}

      {/* ---- Timed out: nothing was recorded ---- */}
      {expired.length ? (
        <details className="fold">
          <summary className="rowlabel">Ran out of time, not recorded ({expired.length})</summary>
          <p className="cap">These timed out and were never recorded. If the bill is real, send it to the bot again.</p>
          <table className="tbl">
            <thead><tr><th>Bill</th><th>Sent</th><th>Expired</th></tr></thead>
            <tbody>
              {expired.map(p => (
                <tr key={p.id}>
                  <td data-label="Bill">{describePayload(p.payload)}</td>
                  <td data-label="Sent">{when(p.proposed_at)}</td>
                  <td data-label="Expired">{when(p.expires_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}

      {/* ---- History: the audit feed (the Activity view) ---- */}
      <details className="fold">
      <summary className="rowlabel">History</summary>
      {!supabaseConfigured ? null : history.length === 0 ? (
        <div className="empty">No activity yet — approved, rejected, and auto-filed actions show up here.</div>
      ) : (
        <table className="tbl">
          <thead>
            <tr>
              <th>When</th>
              <th>Robot</th>
              <th>What</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h, i) => (
              <tr key={i}>
                <td data-label="When">{new Date(h.when).toLocaleString('en-MY')}</td>
                <td data-label="Robot">{h.agent}</td>
                <td data-label="What">{h.note}</td>
                <td data-label="Outcome">
                  <span className={`pill ${pill(h.outcome)}`}>{h.outcome}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </details>
    </>
  )
}
