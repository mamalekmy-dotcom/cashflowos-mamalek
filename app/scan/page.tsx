import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { rm, todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import { NOT_STOCK } from '@/lib/stock-logic'
import BillScanner from './BillScanner'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // reading a bill and asking the owner takes a few seconds

type Line = { text: string; item?: string; qty: number | null; unit: string; amount: number | null }
type Flow = { agent_key: string; status: string; payload: any; proposed_at: string; expires_at: string; decided_at: string | null; approver_chat_id: number | null }
const when = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

// Where a scanned supplier bill is up to on its way to the stock sheet.
function flowStatus(f: Flow | undefined): string | null {
  if (!f) return null
  if (f.status === 'proposed' && new Date(f.expires_at).getTime() <= Date.now()) return 'expired'
  if (f.agent_key === 'stock-draft') return f.status === 'proposed' ? 'owner checking' : 'closed'
  if (f.status === 'proposed') return 'waiting approval'
  if (f.status === 'executed') return 'recorded'
  return f.status
}

// Team see their own scans; owners and managers see everyone's, with who sent each one
// and who recorded it. The full cabinet is Doc Center.
export default async function Scan() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const { data } = await supabase
    .from('documents')
    .select('id, kind, status, merchant, note, amount, created_at, created_by, app_users!documents_created_by_fkey(name)')
    .match(user.role === 'owner' || user.role === 'manager' ? {} : { created_by: user.id })
    .order('created_at', { ascending: false })
    .limit(user.role === 'owner' || user.role === 'manager' ? 60 : 30)

  // The newest stock step for each scan: a question still open, or the Approve card.
  const ids = (data ?? []).map(d => String(d.id))
  const { data: flows } = ids.length
    ? await supabase.from('agent_actions').select('agent_key, status, payload, proposed_at, expires_at, decided_at, approver_chat_id')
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

  return (
    <>
      <h1 className="ph">Scan</h1>
      <p className="cap">Send in supplier bills, invoices and receipts. They go into the stock sheet (or to the owner to approve).</p>
      <BillScanner />
      <p className="cap scan-claim-note">Paid with your own money and want it back? Use <a href="/me/claim">New claim</a> instead. A bill the shop paid for is not a claim.</p>
      {data?.length ? (
        <table className="tbl" style={{ maxWidth: 640 }}>
          <thead><tr><th>What</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>
            {data.map(d => {
              const flow = latest.get(String(d.id))
              const lines: Line[] = flow?.agent_key === 'stock-receipt' ? flow.payload.lines ?? [] : flow?.payload?.bill?.lines ?? []
              const status = flowStatus(flow) ?? d.status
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
                  <td data-label="Status"><span className={`pill ${status.replace(/\s/g, '-')}`}>{status}</span>{recordedBy(flow) ? <span className="cap" style={{ display: 'block', marginTop: 3 }}>{recordedBy(flow)}{flow?.decided_at ? ` · ${when(flow.decided_at)}` : ''}</span> : null}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}
    </>
  )
}
