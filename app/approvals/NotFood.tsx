'use client'

import { useState, useTransition } from 'react'
import { fileAsExpense } from './actions'

// On a bill's Approve card: the whole bill is not food, file it to one Management Report line.
export default function NotFood({ id, categories, usual }: { id: number; categories: string[]; usual?: string }) {
  const [pending, startTransition] = useTransition()
  const [pick, setPick] = useState(usual && categories.includes(usual) ? usual : '')
  const [done, setDone] = useState<string | null>(null)
  if (done) return <p className="decided">{done}</p>
  return (
    <div className="btnrow" style={{ marginTop: 8 }}>
      <select aria-label="Expense category" value={pick} disabled={pending} onChange={e => setPick(e.target.value)}>
        <option value="">Not food? Pick the expense</option>
        {categories.map(c => <option key={c}>{c}</option>)}
      </select>
      <button className="btn ghost" disabled={pending || !pick} onClick={() => startTransition(async () => {
        try { setDone((await fileAsExpense(id, pick)).message) } catch { setDone('Something went wrong. Refresh and try again.') }
      })}>
        {pending ? '…' : 'File whole bill as expense'}
      </button>
    </div>
  )
}
