'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Spinner } from '../_components/PendingIcon'
import { askFix, checkAmounts } from './actions'

export type FormLine = { label: string; unit: string; qty: number | null; price: number | null; amount: number | null }
type Row = { qty: string; price: string; amount: string }
const str = (n: number | null) => (n == null ? '' : String(n))
const num = (s: string) => (s.trim() === '' ? null : Number(s))
const two = (n: number) => Math.round(n * 100) / 100

// The numbers on one bill, editable. "check": a handwritten bill waiting for whoever
// scanned it (Correct, or change them). "fix": a recorded bill with a wrong amount,
// sent to an owner to approve, with a reason.
export default function AmountForm({ mode, id, lines, total, owner }: { mode: 'check' | 'fix'; id: number; lines: FormLine[]; total: number | null; owner?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(mode === 'check')
  const [editing, setEditing] = useState(mode === 'fix')
  const [rows, setRows] = useState<Row[]>(lines.map(l => ({ qty: str(l.qty), price: str(l.price), amount: str(l.amount) })))
  const [sum, setSum] = useState(str(total))
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // qty × price gives the line amount; the lines give the total. Either can still be typed.
  const change = (i: number, key: keyof Row, v: string) => {
    const next = rows.map((r, k) => {
      if (k !== i) return r
      const r2 = { ...r, [key]: v }
      if (key !== 'amount') {
        const q = num(r2.qty), p = num(r2.price)
        if (q != null && p != null && Number.isFinite(q * p)) r2.amount = String(two(q * p))
      }
      return r2
    })
    setRows(next)
    const t = next.reduce((s, r) => s + (num(r.amount) ?? 0), 0)
    if (Number.isFinite(t)) setSum(String(two(t)))
  }

  const bad = rows.some(r => [r.qty, r.price, r.amount].some(v => v.trim() !== '' && !(Number(v) >= 0))) || !(Number(sum) > 0)

  const submit = async (correct: boolean) => {
    setBusy(true)
    setMsg(null)
    const edit = { lines: rows.map(r => ({ qty: num(r.qty), price: num(r.price), amount: num(r.amount) })), total: Number(sum) }
    try {
      const res = mode === 'check'
        ? await checkAmounts(id, correct ? null : edit)
        : await askFix(id, edit.lines, edit.total, reason)
      setMsg({ ok: res.ok, text: res.message })
      if (res.ok) router.refresh()
    } catch {
      setMsg({ ok: false, text: 'Could not send. Check the connection and try again.' })
    }
    setBusy(false)
  }

  if (!open) {
    return <button type="button" className="btn ghost amt-open" onClick={() => setOpen(true)}>✏️ Fix amount</button>
  }
  if (msg?.ok) return <p className="cap amt-msg ok">{msg.text}</p>

  return (
    <div className={`amt-form ${mode}`}>
      {mode === 'check' ? <p className="amt-title">Handwritten bill: is this right?</p> : <p className="amt-title">Fix the numbers{owner ? '' : ' (the owner approves)'}</p>}
      <table className="amt-tbl">
        <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td>{l.label}{l.unit ? <span className="cap"> ({l.unit})</span> : null}</td>
              {(['qty', 'price', 'amount'] as const).map(k => (
                <td key={k}>
                  {editing
                    ? <input className="login-input amt-in" inputMode="decimal" aria-label={`${l.label} ${k}`} value={rows[i][k]} onChange={e => change(i, k, e.target.value)} />
                    : <span>{k === 'qty' ? rows[i][k] || '?' : rows[i][k] ? Number(rows[i][k]).toFixed(2) : '?'}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}><b>Bill total RM</b></td>
            <td>{editing ? <input className="login-input amt-in" inputMode="decimal" aria-label="Bill total" value={sum} onChange={e => setSum(e.target.value)} /> : <b>{Number(sum || 0).toFixed(2)}</b>}</td>
          </tr>
        </tfoot>
      </table>
      {mode === 'fix' ? (
        <input className="login-input" placeholder='Why? e.g. "bill says RM56, bot read RM56.10"' aria-label="Reason" value={reason} onChange={e => setReason(e.target.value)} style={{ marginTop: 6 }} />
      ) : null}
      <div className="btnrow" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        {mode === 'check' && !editing ? (
          <>
            <button type="button" className="btn" disabled={busy} onClick={() => void submit(true)}>{busy ? <Spinner size={14} /> : '✅'} Correct</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setEditing(true)}>✏️ Change numbers</button>
          </>
        ) : (
          <>
            <button type="button" className="btn" disabled={busy || bad || (mode === 'fix' && !reason.trim())} onClick={() => void submit(false)}>
              {busy ? <Spinner size={14} /> : null} {mode === 'check' ? 'Save numbers' : owner ? 'Save fix' : 'Send to owner'}
            </button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => (mode === 'fix' ? setOpen(false) : setEditing(false))}>Cancel</button>
          </>
        )}
      </div>
      {msg ? <p className={`cap amt-msg ${msg.ok ? 'ok' : 'bad'}`}>{msg.text}</p> : null}
    </div>
  )
}
