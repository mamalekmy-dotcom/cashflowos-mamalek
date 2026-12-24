'use client'

import { useState, useTransition } from 'react'
import { correctAction } from './actions'

type Row = { text: string; qty: number | null; unit: string; price: number | null; amount: number | null }
const str = (n: number | null | undefined) => (n == null ? '' : String(n))
const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s))

// The bot misread a number: type what the bill says. It records once the lines add up.
export default function FixNumbers({ id, date, total, rows, today }: { id: number; date: string; total: number | null; rows: Row[]; today: string }) {
  const [day, setDay] = useState(date)
  const [sum, setSum] = useState(str(total))
  const [lines, setLines] = useState(rows.map(r => ({ qty: str(r.qty), price: str(r.price), amount: str(r.amount) })))
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null)
  const [pending, start] = useTransition()
  const set = (i: number, k: 'qty' | 'price' | 'amount', v: string) => { setNote(null); setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l))) }
  if (note?.ok) return <p className="decided" role="status">{note.message}</p>
  return (
    <form className="fix-form" onSubmit={e => {
      e.preventDefault()
      start(async () => {
        try { setNote(await correctAction(id, { date: day, total: num(sum) ?? 0, lines: lines.map(l => ({ qty: num(l.qty), price: num(l.price), amount: num(l.amount) })) })) } catch { setNote({ ok: false, message: 'Something went wrong. Refresh and try again.' }) }
      })
    }}>
      <div className="fix-top">
        <label>Bill date<input type="date" value={day} max={today} onChange={e => { setDay(e.target.value); setNote(null) }} /></label>
        <label>Total (RM)<input inputMode="decimal" value={sum} onChange={e => { setSum(e.target.value); setNote(null) }} /></label>
      </div>
      {rows.map((r, i) => (
        <fieldset key={i}>
          <legend>{r.text}</legend>
          <label>Qty{r.unit ? ` (${r.unit})` : ''}<input inputMode="decimal" value={lines[i].qty} onChange={e => set(i, 'qty', e.target.value)} /></label>
          <label>Price<input inputMode="decimal" value={lines[i].price} onChange={e => set(i, 'price', e.target.value)} /></label>
          <label>Amount<input inputMode="decimal" value={lines[i].amount} onChange={e => set(i, 'amount', e.target.value)} /></label>
        </fieldset>
      ))}
      {note ? <p className="ask-warn" role="alert">{note.message}</p> : null}
      <button className="btn" disabled={pending}>{pending ? 'Saving…' : 'Save and record'}</button>
    </form>
  )
}
