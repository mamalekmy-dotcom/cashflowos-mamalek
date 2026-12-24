'use client'

// The tiny interactive leaf on the Approvals tab. It CANNOT import lib/actions.ts
// (that's server-only) — it calls the 'use server' wrapper in app/approvals/actions.ts
// instead. One claim implementation, two front doors (here + Telegram).
import { useState, useTransition } from 'react'
import { approveAction, rejectAction } from '@/app/approvals/actions'

// `yes` says what will happen. `keep`: also offer to record a bill without its new price.
// `no` null: Reject lives elsewhere on the card.
export default function ApproveButtons({ id, yes = 'Approve', no = 'Reject', keep }: { id: number; yes?: string; no?: string | null; keep?: string }) {
  const [pending, startTransition] = useTransition()
  const [done, setDone] = useState<string | null>(null)

  // Once decided, replace the buttons with the result line (no re-tapping).
  if (done) return <p className="decided" role="status">{done}</p>

  const decide = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    startTransition(async () => {
      try {
        const r = await fn()
        setDone(r.message)
      } catch {
        setDone('Something went wrong — refresh and try again.')
      }
    })

  return (
    <div className="btnrow wrap">
      <button className="btn" disabled={pending} onClick={() => decide(() => approveAction(id))}>
        {pending ? 'Saving…' : yes}
      </button>
      {keep ? <button className="btn ghost" disabled={pending} onClick={() => decide(() => approveAction(id, true))}>{keep}</button> : null}
      {no ? <button className="btn ghost" disabled={pending} onClick={() => decide(() => rejectAction(id))}>{no}</button> : null}
    </div>
  )
}
