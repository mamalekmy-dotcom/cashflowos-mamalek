'use client'

import { useState, useTransition } from 'react'
import { fileAsExpense } from './actions'

// The whole bill is not food (or is on the wrong expense line): file it to one Management Report line.
export default function NotFood({ id, categories, usual, label = 'Not food? Move to' }: { id: number; categories: string[]; usual?: string; label?: string }) {
  const [pending, startTransition] = useTransition()
  const [pick, setPick] = useState(usual && categories.includes(usual) ? usual : '')
  const [done, setDone] = useState<string | null>(null)
  if (done) return <p className="decided" role="status">{done}</p>
  return (
    <div className="btnrow wrap">
      <select aria-label={label} value={pick} disabled={pending} onChange={e => setPick(e.target.value)}>
        <option value="">{label}…</option>
        {categories.map(c => <option key={c}>{c}</option>)}
      </select>
      <button className="btn ghost" disabled={pending || !pick} onClick={() => startTransition(async () => {
        try { setDone((await fileAsExpense(id, pick)).message) } catch { setDone('Something went wrong. Refresh and try again.') }
      })}>
        {pending ? '…' : 'Move'}
      </button>
    </div>
  )
}
