'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { Dict } from '@/lib/i18n'
import { applyLeave } from '../../hr/actions'
import { NOTICE_DAYS } from '@/lib/hr/rules'

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

// Crew apply for annual leave. The next 9 weeks show days someone in their department is
// already off (red, no names). Tap a day to set the first day, tap again for the last.
export default function LeaveApplyForm({ t, today, teamOff, left }: { t: Dict; today: string; teamOff: Record<string, number>; left: number | null }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null)
  const [pending, start] = useTransition()
  const router = useRouter()
  const startDay = addDays(today, NOTICE_DAYS)
  const lead = (new Date(`${startDay}T00:00:00Z`).getUTCDay() + 6) % 7
  const days = Array.from({ length: 63 }, (_, i) => addDays(startDay, i))
  const tap = (d: string) => {
    if (!from || (from && to) || d < from) { setFrom(d); setTo('') } else setTo(d)
  }
  const end = to || from
  const inRange = (d: string) => from && d >= from && d <= end
  const clashDays = days.filter(d => inRange(d) && teamOff[d])

  return (
    <form className="admin-card" onSubmit={e => {
      e.preventDefault()
      start(async () => {
        const r = await applyLeave({ type: 'AL', start: from, end, startPart: 'full', endPart: 'full', reason })
        setMsg(r)
        if (r.ok) { setFrom(''); setTo(''); setReason(''); router.refresh() }
      })
    }}>
      <p className="rowlabel">{t['leave.apply']}</p>
      <p className="cap" style={{ marginTop: 0 }}><strong>{t['leave.notice']}</strong> {t['leave.calNote']}</p>
      <div className="lc-grid">
        {WEEK.map(w => <div key={w} className="lc-head">{w}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {days.map(d => (
          <button key={d} type="button" onClick={() => tap(d)}
            className={`lc-day mini${teamOff[d] ? ' clash' : ''}${inRange(d) ? ' picked' : ''}`}>
            <span className="lc-num">{Number(d.slice(8))}{d.slice(8) === '01' ? ` ${new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}` : ''}</span>
            {teamOff[d] ? <span className="lc-row" style={{ fontSize: 9 }}>{teamOff[d]} {t['leave.teamOff']}</span> : null}
          </button>
        ))}
      </div>
      <div className="crew-two" style={{ marginTop: 10 }}>
        <label className="cap">{t['leave.from']}<input className="login-input" type="date" min={startDay} value={from} onChange={e => { setFrom(e.target.value); if (to && to < e.target.value) setTo('') }} /></label>
        <label className="cap">{t['leave.to']}<input className="login-input" type="date" min={from || startDay} value={to} onChange={e => setTo(e.target.value)} /></label>
      </div>
      <input className="login-input" placeholder={t['leave.reason']} value={reason} onChange={e => setReason(e.target.value)} style={{ marginTop: 10 }} />
      {clashDays.length ? <p className="login-error" style={{ margin: '8px 0 0' }}>⚠ {clashDays.length} × {t['leave.calNote'].split('.')[0]}</p> : null}
      {msg ? <p className={msg.ok ? 'crew-ok' : 'login-error'}>{msg.ok ? '✓ ' : ''}{msg.message}</p> : null}
      <button className="btn" type="submit" disabled={pending || !from || left === 0} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.sending'] : t['leave.send']}</button>
    </form>
  )
}
