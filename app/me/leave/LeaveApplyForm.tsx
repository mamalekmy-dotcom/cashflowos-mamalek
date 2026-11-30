'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { Dict } from '@/lib/i18n'
import { applyLeave } from '../../hr/actions'
import { NOTICE_DAYS } from '@/lib/hr/rules'

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const AHEAD = 120 // how far ahead crew can book
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const ymShift = (ym: string, n: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

// Crew apply for annual leave on a month calendar like the owners' one (‹ month ›).
// Red = someone in my department is off (no names). Green/amber = my own leave.
// Grey = too soon (leave needs NOTICE_DAYS days' notice). Tap first day, then last day.
export default function LeaveApplyForm({ t, today, teamOff, mine, left }: {
  t: Dict; today: string; teamOff: Record<string, number>; mine: Record<string, string>; left: number | null
}) {
  const first = addDays(today, NOTICE_DAYS)
  const last = addDays(today, AHEAD)
  const [month, setMonth] = useState(first.slice(0, 7))
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null)
  const [pending, start] = useTransition()
  const router = useRouter()

  const end = to || from
  const inRange = (d: string) => !!from && d >= from && d <= end
  const tap = (d: string) => { setMsg(null); if (!from || to || d < from) { setFrom(d); setTo('') } else setTo(d) }
  const daysIn = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
  const cells = Array.from({ length: daysIn }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  const lead = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7
  const picked = from ? Array.from({ length: Math.round((Date.parse(end) - Date.parse(from)) / 86_400_000) + 1 }, (_, i) => addDays(from, i)) : []
  const clashDays = picked.filter(d => teamOff[d])
  const canPrev = month > first.slice(0, 7)
  const canNext = month < last.slice(0, 7)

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
      <p className="cap" style={{ marginTop: 0 }}><strong>{t['leave.notice']}</strong> {t['leave.pickHint']}</p>

      <div className="card-head" style={{ margin: '4px 0 10px' }}>
        <button type="button" className="btn ghost" disabled={!canPrev} onClick={() => setMonth(ymShift(month, -1))}>‹</button>
        <strong>{monthName(month)}</strong>
        <button type="button" className="btn ghost" disabled={!canNext} onClick={() => setMonth(ymShift(month, 1))}>›</button>
      </div>
      <div className="lc-legend cap">
        <span><span className="lc-dot clash" /> {t['leave.legendTeam']}</span>
        <span><span className="lc-dot ok" /> {t['leave.legendMine']}</span>
        <span><span className="lc-dot shut" /> {t['leave.legendShut']}</span>
      </div>
      <div className="lc-grid">
        {WEEK.map(w => <div key={w} className="lc-head">{w}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {cells.map(d => {
          const shut = d < first || d > last
          const my = mine[d]
          return (
            <button key={d} type="button" disabled={shut} onClick={() => tap(d)}
              className={`lc-day${shut ? ' shut' : ''}${teamOff[d] && !shut ? ' clash' : ''}${d === today ? ' today' : ''}${inRange(d) ? ' picked' : ''}`}>
              <span className="lc-num">{Number(d.slice(8))}</span>
              {my ? <span className="lc-row"><span className={`lc-chip ${my === 'approved' ? 'ok' : 'wait'}`}>{t['leave.me']}</span></span> : null}
              {teamOff[d] && !shut ? <span className="lc-row" style={{ fontSize: 9 }}>{teamOff[d]} {t['leave.teamOff']}</span> : null}
            </button>
          )
        })}
      </div>

      <div className="admin-card" style={{ marginTop: 12 }}>
        {from ? (
          <>
            <p className="rowlabel" style={{ marginBottom: 6 }}>
              {t['leave.yourPick']}: {from === end ? longDay(from) : `${longDay(from)} – ${longDay(end)}`} · {picked.length} {t['leave.days']}
            </p>
            {clashDays.length
              ? <p className="login-error" style={{ margin: '4px 0' }}>⚠ {clashDays.map(longDay).join(', ')}: {t['leave.clashPick']}</p>
              : <p className="cap" style={{ margin: '4px 0' }}>✅ {t['leave.noClash']}</p>}
            {!to ? <p className="cap" style={{ margin: '4px 0' }}>{t['leave.tapLast']}</p> : null}
            <button type="button" className="btn ghost" style={{ marginTop: 6 }} onClick={() => { setFrom(''); setTo('') }}>{t['leave.clear']}</button>
          </>
        ) : <p className="cap" style={{ margin: 0 }}>{t['leave.tapFirst']}</p>}
      </div>

      <input className="login-input" placeholder={t['leave.reason']} value={reason} onChange={e => setReason(e.target.value)} style={{ marginTop: 10 }} />
      {!left ? <p className="login-error">{t['leave.noneLeft']}</p> : null}
      {msg ? <p className={msg.ok ? 'crew-ok' : 'login-error'}>{msg.ok ? '✓ ' : ''}{msg.message}</p> : null}
      <button className="btn" type="submit" disabled={pending || !from || !left} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.sending'] : t['leave.send']}</button>
    </form>
  )
}
