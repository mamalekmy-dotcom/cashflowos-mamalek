'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { markClosed, refreshFromSheet } from './actions'
import { Spinner } from '../_components/PendingIcon'

export function RefreshButton() {
  const [message, setMessage] = useState('')
  const [pending, run] = useTransition()
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 16 }}>
      <button className="btn ghost" type="button" disabled={pending} onClick={() => run(async () => setMessage((await refreshFromSheet()).message))}>
        {pending ? 'Reading Stock 2026…' : 'Refresh from Stock 2026 now'}
      </button>
      {message ? <span className="cap" style={{ margin: 0 }}>{message}</span> : null}
    </div>
  )
}

// Shows a spinner while saving and says what happened (a failed tap used to look like nothing).
export function ClosedButton({ month, closed }: { month: string; closed: boolean }) {
  const router = useRouter()
  const [pending, run] = useTransition()
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null)
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 4 }}>
      <button className="btn ghost" type="button" disabled={pending} style={{ padding: '5px 10px', fontSize: 13 }}
        onClick={() => run(async () => {
          setMsg(null)
          try { const r = await markClosed(month, !closed); setMsg(r); if (r.ok) router.refresh() }
          catch { setMsg({ ok: false, message: 'Could not save. Check your connection and try again.' }) }
        })}>
        {pending ? <Spinner size={14} /> : null} {closed ? 'Undo' : 'Closing count done'}
      </button>
      {msg ? <span className={msg.ok ? 'crew-ok' : 'login-error'} style={{ fontSize: 12, margin: 0 }}>{msg.message}</span> : null}
    </span>
  )
}
