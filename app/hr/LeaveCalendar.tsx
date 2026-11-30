'use client'
import { useState } from 'react'

export type CalEntry = { name: string; status: string; type: string }
export type CalCell = { date: string; foh: CalEntry[]; boh: CalEntry[]; other: CalEntry[]; clash: string[] }

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const dayNum = (d: string) => Number(d.slice(8))
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })

// Month grid: each day shows FOH and BOH people off (green approved, amber waiting).
// A red day = 2+ people off in the same department. Tap a day for the names.
export default function LeaveCalendar({ cells, today, typeNames }: { cells: CalCell[]; today: string; typeNames: Record<string, string> }) {
  const [pick, setPick] = useState<string | null>(cells.find(c => c.date === today)?.date ?? null)
  const lead = (new Date(`${cells[0].date}T00:00:00Z`).getUTCDay() + 6) % 7
  const sel = cells.find(c => c.date === pick)
  const chip = (e: CalEntry, i: number) => <span key={i} className={`lc-chip ${e.status === 'approved' ? 'ok' : 'wait'}`}>{e.name.split(' ')[0]}</span>
  return (
    <>
      <div className="lc-legend cap">
        <span><span className="lc-dot ok" /> approved</span>
        <span><span className="lc-dot wait" /> waiting</span>
        <span><span className="lc-dot clash" /> clash (2+ in one dept)</span>
      </div>
      <div className="lc-grid">
        {WEEK.map(w => <div key={w} className="lc-head">{w}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {cells.map(c => (
          <button key={c.date} type="button" className={`lc-day${c.clash.length ? ' clash' : ''}${c.date === today ? ' today' : ''}${c.date === pick ? ' picked' : ''}`} onClick={() => setPick(c.date)}>
            <span className="lc-num">{dayNum(c.date)}</span>
            {c.foh.length ? <span className="lc-row"><b>F</b>{c.foh.map(chip)}</span> : null}
            {c.boh.length ? <span className="lc-row"><b>B</b>{c.boh.map(chip)}</span> : null}
          </button>
        ))}
      </div>
      {sel ? (
        <div className="admin-card" style={{ marginTop: 12 }}>
          <p className="rowlabel" style={{ marginBottom: 6 }}>{longDay(sel.date)}{sel.clash.length ? <span className="pill overdue" style={{ marginLeft: 8 }}>Clash: {sel.clash.join(', ')}</span> : null}</p>
          {(['FOH', 'BOH', 'Other'] as const).map(d => {
            const list = d === 'FOH' ? sel.foh : d === 'BOH' ? sel.boh : sel.other
            if (d === 'Other' && !list.length) return null
            return (
              <p key={d} className="cap" style={{ margin: '4px 0' }}>
                <strong>{d}:</strong> {list.length ? list.map(e => `${e.name} (${typeNames[e.type] ?? e.type}${e.status === 'pending' ? ', waiting' : ''})`).join(', ') : 'nobody off'}
              </p>
            )
          })}
        </div>
      ) : null}
    </>
  )
}
