'use client'

import { useState, useTransition } from 'react'
import { answerCountAction } from './actions'

type Guess = { qty: number; note: string }
// One exact question on a bill: how many packets (or kg) a line really is. The likely
// answers are buttons; any other number can be typed.
export default function CountAnswer({ id, index, unit, guesses, keep }: { id: number; index: number; unit: string; guesses: Guess[]; keep?: string }) {
  const [typed, setTyped] = useState('')
  const [note, setNote] = useState<{ ok: boolean; message: string } | null>(null)
  const [pending, start] = useTransition()
  const send = (qty: number | 'keep') => start(async () => {
    try { setNote(await answerCountAction(id, index, qty)) } catch { setNote({ ok: false, message: 'Something went wrong. Refresh and try again.' }) }
  })
  const n = Number(typed)
  if (note?.ok) return <p className="decided" role="status">{note.message}</p>
  return (
    <>
      <div className="btnrow wrap">
        {guesses.map((g, i) => (
          <button key={g.qty} type="button" className={i ? 'btn ghost' : 'btn'} disabled={pending} onClick={() => send(g.qty)}>
            {g.qty.toLocaleString('en-MY', { maximumFractionDigits: 3 })} {unit} <small>({g.note})</small>
          </button>
        ))}
        {keep ? <button type="button" className="btn ghost" disabled={pending} onClick={() => send('keep')}>{keep}</button> : null}
      </div>
      <form className="btnrow wrap ask-type" onSubmit={e => { e.preventDefault(); if (n > 0) send(n); else setNote({ ok: false, message: 'Type a number above 0.' }) }}>
        <label htmlFor={`count-${id}`}>{guesses.length || keep ? 'Another number' : 'How many'}{unit ? ` (${unit})` : ''}</label>
        <input id={`count-${id}`} inputMode="decimal" value={typed} autoComplete="off" onChange={e => { setTyped(e.target.value); setNote(null) }} />
        <button type="submit" className={guesses.length ? 'btn ghost' : 'btn'} disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
      </form>
      {note ? <p className="ask-warn" role="alert">{note.message}</p> : null}
    </>
  )
}
