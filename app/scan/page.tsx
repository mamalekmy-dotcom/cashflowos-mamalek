import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { rm, todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import { NOT_STOCK } from '@/lib/stock-logic'
import BillScanner from './BillScanner'
import AutoRefresh from '../_components/AutoRefresh'
import AmountForm from './AmountForm'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // reading a bill and asking the owner takes a few seconds

type Line = { text: string; item?: string; qty: number | null; unit: string; amount: number | null }
type Flow = { id: number; agent_key: string; status: string; payload: any; result: any; proposed_at: string; expires_at: string; decided_at: string | null; approver_chat_id: number | null }
const when = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

// Where a scan is up to, in three colours: green recorded, amber waiting (or the finance
// bot checking a possible duplicate), red duplicate or not recorded.
type Shown = { tone: 'ok' | 'wait' | 'bad' | 'grey'; text: string }
function scanStatus(d: { status: string; scan_state: string | null; scan_note: string | null }, f: Flow | undefined): Shown {
  if (d.scan_state === 'duplicate') return { tone: 'bad', text: 'Duplicate, not added' }
  if (d.scan_state === 'error') return { tone: 'bad', text: 'Not recorded' }
  if (f) {
    const expired = f.status === 'proposed' && new Date(f.expires_at).getTime() <= Date.now()
    if (expired) return { tone: 'bad', text: 'Timed out, not recorded' }
    if (f.agent_key === 'stock-receipt') {
      if (f.status === 'executed') return f.result?.removed ? { tone: 'bad', text: 'Undone by owner' } : f.result?.kind === 'stock_duplicate' ? { tone: 'bad', text: 'Duplicate, not added' } : { tone: 'ok', text: 'Recorded' }
      if (f.status === 'proposed') return { tone: 'wait', text: 'Waiting for owner approval' }
      if (f.status === 'rejected') return { tone: 'bad', text: 'Rejected by owner' }
    }
    if (f.agent_key === 'stock-draft' && f.status === 'proposed') {
      if (f.payload?.amountAsk && !f.payload?.amountOk) return { tone: 'wait', text: 'Check the numbers' }
      return f.payload?.dupOf && !f.payload?.dupOk ? { tone: 'wait', text: 'Finance bot checking: maybe sent twice' } : { tone: 'wait', text: 'Waiting for owner' }
    }
  }
  if (d.status === 'accepted') return { tone: 'ok', text: 'Accepted' }
  if (d.status === 'rejected') return { tone: 'bad', text: 'Rejected' }
  if (f?.agent_key === 'stock-draft') return { tone: 'grey', text: 'Closed' }
  return { tone: 'wait', text: 'Waiting for owner' }
}

// Team see their own scans; owners and managers see everyone's, with who sent each one
// and who recorded it. The full cabinet is Doc Center.
export default async function Scan() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const { data } = await supabase
    .from('documents')
    .select('id, kind, status, merchant, note, amount, created_at, created_by, scan_state, scan_note, twin, app_users!documents_created_by_fkey(name)')
    .match(user.role === 'owner' || user.role === 'manager' ? {} : { created_by: user.id })
    .order('created_at', { ascending: false })
    .limit(user.role === 'owner' || user.role === 'manager' ? 60 : 30)

  // The newest stock step for each scan: a question still open, or the Approve card.
  const ids = (data ?? []).map(d => String(d.id))
  const { data: flows } = ids.length
    ? await supabase.from('agent_actions').select('id, agent_key, status, payload, result, proposed_at, expires_at, decided_at, approver_chat_id')
      .in('agent_key', ['stock-draft', 'stock-receipt']).in('payload->>scanDocId', ids)
      .order('proposed_at', { ascending: true })
    : { data: [] }
  const { data: tg } = await supabase.from('app_users').select('name, telegram_id').not('telegram_id', 'is', null)
  const approver = (chat: number | null) => (chat ? ((tg ?? []) as any[]).find(u => String(u.telegram_id) === String(chat))?.name ?? 'owner' : null)
  // Who recorded it: the robot (all checks passed) or the owner who tapped Approve.
  const recordedBy = (f: Flow | undefined) => {
    if (!f || f.agent_key !== 'stock-receipt' || f.status !== 'executed') return null
    if (f.payload?.auto) return 'Auto, all checks passed'
    return `Approved by ${approver(f.approver_chat_id) ?? 'owner'}`
  }
  const latest = new Map<string, Flow>()
  for (const f of (flows ?? []) as Flow[]) latest.set(String(f.payload?.scanDocId), f)
  const shown = new Map((data ?? []).map(d => [d.id, scanStatus(d as any, latest.get(String(d.id)))]))
  const anyWaiting = [...shown.values()].some(s => s.tone === 'wait')
  // Fixes asked for and still waiting for an owner, by recorded bill.
  const receiptIds = [...latest.values()].filter(f => f.agent_key === 'stock-receipt' && f.status === 'executed').map(f => String(f.id))
  const { data: fixRows } = receiptIds.length
    ? await supabase.from('agent_actions').select('payload').eq('agent_key', 'stock-fix').eq('status', 'proposed')
      .gt('expires_at', new Date().toISOString()).in('payload->>receiptId', receiptIds)
    : { data: [] }
  const fixWaiting = new Map(((fixRows ?? []) as { payload: any }[]).map(r => [Number(r.payload.receiptId), r.payload]))
  const isBoss = user.role === 'owner' || user.role === 'manager'
  const formLines = (ls: any[]) => ls.map(l => ({ label: l.item && l.item !== NOT_STOCK ? l.item : l.text, unit: l.unit ?? '', qty: l.qty ?? null, price: l.price ?? null, amount: l.amount ?? null }))

  return (
    <>
      <h1 className="ph">Scan</h1>
      <p className="cap">Send in supplier bills, invoices and receipts. They go into the stock sheet (or to the owner to approve).</p>
      <AutoRefresh when={anyWaiting} />
      <BillScanner />
      <p className="cap scan-claim-note">Paid with your own money and want it back? Use <a href="/me/claim">New claim</a> instead. A bill the shop paid for is not a claim.</p>
      {data?.length ? (
        <table className="tbl" style={{ maxWidth: 640 }}>
          <thead><tr><th>What</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>
            {data.map(d => {
              const flow = latest.get(String(d.id))
              const lines: Line[] = flow?.agent_key === 'stock-receipt' ? flow.payload.lines ?? [] : flow?.payload?.bill?.lines ?? []
              const st = shown.get(d.id)!
              const twin = (d as any).twin as { label: string; sentBy: string; at: string; state: string } | null
              return (
                <tr key={d.id}>
                  <td data-label="What">
                    <b style={{ fontWeight: 600 }}>{d.merchant ?? flow?.payload?.printed ?? flow?.payload?.bill?.supplier ?? d.note ?? d.kind}</b>
                    <span className="cap" style={{ display: 'block' }}>Sent by {(d.app_users as unknown as { name: string } | null)?.name ?? '—'} · {when(d.created_at)}</span>
                    {lines.length ? (
                      <ul className="cap" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {lines.map((l, i) => (
                          <li key={i}>
                            {l.item && l.item !== NOT_STOCK ? l.item : l.text}
                            {l.item === NOT_STOCK ? ' (Others)' : ''}: {l.qty ?? '?'} {l.unit} · {l.amount != null ? rm(Number(l.amount)) : '?'}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                  <td data-label="Amount">{d.amount != null ? rm(Number(d.amount)) : '—'}</td>
                  <td data-label="Status"><span className={`up-badge ${st.tone}`}>{st.text}</span>
                    {st.tone !== 'ok' && (d as any).scan_note ? <span className="cap scan-status">{(d as any).scan_note}</span> : null}
                    {twin && st.tone !== 'ok' ? <span className="cap scan-status">Earlier: {twin.label}{twin.sentBy ? `, by ${twin.sentBy}` : ''}{twin.at ? `, ${when(twin.at)}` : ''}</span> : null}
                    {recordedBy(flow) ? <span className="cap" style={{ display: 'block', marginTop: 3 }}>{recordedBy(flow)}{flow?.decided_at ? ` · ${when(flow.decided_at)}` : ''}</span> : null}
                    {flow?.payload?.fixes?.length ? <span className="cap scan-status">Fixed: was {rm(Number(flow.payload.fixes[0].from))}, by {flow.payload.fixes[flow.payload.fixes.length - 1].by}</span> : null}
                    {flow && fixWaiting.has(flow.id) ? <span className="cap scan-status">Fix asked: {rm(Number(fixWaiting.get(flow.id).to))}, waiting for the owner</span> : null}
                    {flow?.agent_key === 'stock-draft' && flow.status === 'proposed' && flow.payload?.amountAsk && !flow.payload?.amountOk && (isBoss || d.created_by === user.id)
                      ? <AmountForm mode="check" id={flow.id} lines={formLines(flow.payload.bill?.lines ?? [])} total={flow.payload.bill?.total ?? null} />
                      : null}
                    {st.tone === 'ok' && flow?.agent_key === 'stock-receipt' && !fixWaiting.has(flow.id) && (isBoss || d.created_by === user.id)
                      ? <AmountForm mode="fix" id={flow.id} lines={formLines(flow.payload.lines ?? [])} total={flow.payload.total ?? null} owner={user.role === 'owner'} />
                      : null}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}
    </>
  )
}
