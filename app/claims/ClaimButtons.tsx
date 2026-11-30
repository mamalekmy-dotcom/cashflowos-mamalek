'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { decideClaim, decideMC } from './actions'

export default function ClaimButtons({ id, category, status }: { id: number; category: string; status: string }) {
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const router = useRouter()
  const salaryMonth = new Date().toLocaleDateString('en-GB', { month: 'short', timeZone: 'Asia/Kuala_Lumpur' })
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => { const r = await fn(); setMsg(r.message); if (r.ok) router.refresh() })
  const buttons = category === 'mc'
    ? status === 'new' ? [['Approve MC', () => decideMC(id, true)], ['Reject', () => decideMC(id, false)]] : []
    : status === 'new' ? [['Approve', () => decideClaim(id, 'approve')], ['Reject', () => decideClaim(id, 'reject')]]
      : status === 'approved' || status === 'filed' ? [[`Add to ${salaryMonth} salary`, () => decideClaim(id, 'paid')]] : []
  if (!buttons.length && !msg) return null
  return (
    <div className="btnrow" style={{ marginTop: 8, flexWrap: 'wrap' }}>
      {(buttons as [string, () => Promise<{ ok: boolean; message: string }>][]).map(([label, fn], i) => (
        <button key={label} type="button" className={`btn${i ? ' ghost' : ''}`} disabled={pending} onClick={() => run(fn)}>{label}</button>
      ))}
      {msg ? <span className="cap" style={{ alignSelf: 'center' }}>{msg}</span> : null}
    </div>
  )
}
