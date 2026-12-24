'use client'

import { useState, useTransition } from 'react'
import { rejectAction, undoAction } from './actions'

// Undo a recorded bill, or reject a waiting one: a second tap says yes, so a slip does nothing.
export default function TapTwice({ id, what }: { id: number; what: 'undo' | 'reject' }) {
  const [sure, setSure] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()
  if (done) return <p className="decided" role="status">{done}</p>
  if (!sure) return <button type="button" className="btn ghost" onClick={() => setSure(true)}>{what === 'undo' ? 'Undo' : 'Reject bill'}</button>
  return (
    <span className="btnrow wrap" style={{ alignItems: 'center' }}>
      <span className="ask-warn">{what === 'undo' ? 'Take this bill out? You would have to send it again.' : 'Reject? Nothing is recorded.'}</span>
      <button type="button" className="btn danger" disabled={pending} onClick={() => start(async () => {
        try { setDone((await (what === 'undo' ? undoAction(id) : rejectAction(id))).message) } catch { setDone('Something went wrong. Refresh and try again.') }
      })}>{pending ? '…' : what === 'undo' ? 'Yes, take it out' : 'Yes, reject'}</button>
      <button type="button" className="btn ghost" disabled={pending} onClick={() => setSure(false)}>No</button>
    </span>
  )
}
