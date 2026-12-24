import { supabase, supabaseConfigured } from '@/lib/supabase'
import { rm } from '@/lib/records'
import { getCurrentUser } from '@/lib/auth'
import Empty from '@/app/_components/Empty'
import ApproveButtons from '@/app/_components/ApproveButtons'
import { draftQuestions } from '@/lib/draft-question'
import DraftAnswer from './DraftAnswer'
import NotFood from './NotFood'
import ViewBill from './ViewBill'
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
  const view = (p: { payload: any }, name: string) => {
    const url = signed?.find(s => s.path === photoOf(p.payload))?.signedUrl
    const pdf = String(p.payload?.mime ?? '').includes('pdf')
    return <ViewBill src={url && !pdf ? url : undefined} link={(pdf ? url : undefined) ?? p.payload?.driveLink ?? undefined} name={name} />
  }
  // A possible duplicate shows both photos, NEW and EARLIER, side by side.
  const sign = async (path?: string) => (path ? (await supabase.storage.from('vault').createSignedUrl(path, 3600)).data?.signedUrl : undefined)
  const dupPics = new Map<number, { mine?: string; theirs?: string; link?: string }>()
  await Promise.all(asking.filter(p => p.payload?.dupTwin && !p.payload?.dupOk).map(async p => {
    dupPics.set(p.id, { mine: await sign(p.payload.storagePath), theirs: await sign(p.payload.dupTwin.storagePath), link: p.payload.dupTwin.driveLink })
  }))

  return (
    <>
      <h1 className="ph">Approvals</h1>
      <p className="cap">What your robots want to do — approve or reject here, or from Telegram. Same decision either way.</p>

      {/* ---- Pending: the "needs your YES" list ---- */}
      <p className="rowlabel">Needs your YES{yes.length ? ` (${yes.length})` : ''}</p>
      {!supabaseConfigured ? (
        <Empty />
      ) : yes.length === 0 ? (
        <div className="empty">All clear — nothing is waiting for your yes right now.</div>
      ) : (
        yes.map(p => (
          <div className="agent-card" key={p.id}>
            <p className="ac-name">
              <span>{describePayload(p.payload)}</span>
              <span className="pill proposed">needs your YES</span>
            </p>
            <p className="ac-role">
              From <b>{p.agent_key}</b> · sent {when(p.proposed_at)} · <b>expires {when(p.expires_at)}</b>
            </p>
            <div style={{ marginTop: 12 }}>
              <div className="btnrow" style={{ marginBottom: 8 }}>{view(p, p.payload?.printed || p.payload?.merchant || 'bill')}</div>
              <ApproveButtons id={p.id} />
              {p.agent_key === 'stock-receipt' ? <NotFood id={p.id} categories={lines} usual={p.payload?.expense} /> : null}
            </div>
          </div>
        ))
      )}

      {/* ---- Bills stuck on a question in Telegram ---- */}
      {asking.length ? (
        <>
          <p className="rowlabel" style={{ marginTop: 28 }}>Waiting for your answer on Telegram ({asking.length})</p>
          <p className="cap">These bills are not recorded yet. Answer here or in Telegram, whichever is easier. After each answer the bot asks the next question, or sends the Approve card (it shows up under Needs your YES after a refresh).</p>
          {asking.map(p => {
            const q = questions.get(p.id)
            const pics = dupPics.get(p.id)
            return (
              <div className="agent-card" key={p.id}>
                <p className="ac-name"><span>{describePayload(p.payload)}</span><span className={`pill ${q?.kind === 'duplicate' ? 'overdue' : 'proposed'}`}>{q?.kind === 'duplicate' ? 'possible duplicate' : 'question open'}</span></p>
                {pics ? (
                  <div className="twin-card wait" style={{ marginTop: 8 }}>
                    <div className="twin-pics">
                      <figure>{pics.mine ? <a href={pics.mine} target="_blank" rel="noreferrer"><img src={pics.mine} alt="New bill" /></a> : <span className="scan-pdf">No photo</span>}<figcaption>NEW</figcaption></figure>
                      <figure>{pics.theirs ? <a href={pics.theirs} target="_blank" rel="noreferrer"><img src={pics.theirs} alt="Earlier bill" /></a> : pics.link ? <a className="scan-pdf" href={pics.link} target="_blank" rel="noreferrer">Open</a> : <span className="scan-pdf">No photo</span>}<figcaption>EARLIER</figcaption></figure>
                    </div>
                  </div>
                ) : null}
                <p className="ac-role">Sent {when(p.proposed_at)} · <b>expires {when(p.expires_at)}</b></p>
                <div className="btnrow" style={{ margin: '8px 0' }}>{view(p, p.payload?.bill?.supplier || 'bill')}</div>
                {q ? <DraftAnswer id={p.id} ask={q.ask} choices={q.choices} newItem={q.newItem} /> : <p className="ac-lastrun">Could not read the stock sheet just now. Refresh to try again.</p>}
              </div>
            )
          })}
        </>
      ) : null}

      {/* ---- Recorded lately: look again, or move a bill that isn't food ---- */}
      {recent.length ? (
        <details style={{ marginTop: 28 }}>
          <summary className="rowlabel" style={{ cursor: 'pointer' }}>Recorded in the last {RECENT_DAYS} days ({recent.length}): fix a mistake</summary>
          <p className="cap">Approved a bill that isn&apos;t food? Pick the expense and it moves out of the stock sheet and COGS, onto the Management Report.</p>
          {recent.map(r => (
            <div className="agent-card" key={r.id}>
              <p className="ac-name">
                <span>{[r.payload.printed || r.payload.supplier, r.payload.date, rm(Number(r.payload.total) || 0)].filter(Boolean).join(' · ')}</span>
                <span className="pill executed">{r.payload.expenseOnly ? r.payload.expense || 'Others' : 'stock sheet'}</span>
              </p>
              <p className="ac-role">{(r.payload.lines ?? []).slice(0, 6).map((l: any) => (l.item && l.item !== '(not stock)' ? l.item : l.text)).join(', ')}</p>
              <div className="btnrow" style={{ marginTop: 8 }}>{view(r, r.payload.printed || r.payload.supplier || 'bill')}</div>
              <NotFood id={r.id} categories={lines} usual={r.payload.expense} />
            </div>
          ))}
        </details>
      ) : null}

      {/* ---- Timed out: nothing was recorded ---- */}
      {expired.length ? (
        <>
          <p className="rowlabel" style={{ marginTop: 28 }}>Expired, not recorded ({expired.length})</p>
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
        </>
      ) : null}

      {/* ---- History: the audit feed (the Activity view) ---- */}
      <p className="rowlabel" style={{ marginTop: 28 }}>History</p>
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
    </>
  )
}
