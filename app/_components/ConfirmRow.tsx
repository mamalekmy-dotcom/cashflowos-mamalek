'use client'
import { useState } from 'react'
import { Spinner } from './PendingIcon'

// An on-page "are you sure?" with an optional reason, instead of the browser's pop-up
// (which the app's built-in browser and some phones don't show).
export default function ConfirmRow({ text, action, busy, withReason = true, onConfirm, onCancel }: {
  text: string; action: string; busy: boolean; withReason?: boolean
  onConfirm: (reason: string) => void; onCancel: () => void
}) {
  const [reason, setReason] = useState('')
  return (
    <div className="confirm-row" role="group" aria-label={text}>
      <p className="cap" style={{ margin: 0 }}>{text}</p>
      {withReason ? <input className="login-input" placeholder="Reason (optional)" value={reason} onChange={e => setReason(e.target.value)} autoFocus /> : null}
      <div className="btnrow">
        <button type="button" className="btn danger" disabled={busy} onClick={() => onConfirm(reason)}>{busy ? <Spinner size={15} /> : null} {action}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Keep it</button>
      </div>
    </div>
  )
}
