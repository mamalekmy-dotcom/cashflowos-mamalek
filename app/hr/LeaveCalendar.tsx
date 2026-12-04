'use client'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { adminAddLeave, adminRemoveLeave } from './actions'
import { Spinner } from '../_components/PendingIcon'
import ConfirmRow from '../_components/ConfirmRow'

export type CalEntry = { name: string; status: string; type: string; personId?: number; reqId?: number }
export type CalCell = { date: string; foh: CalEntry[]; boh: CalEntry[]; other: CalEntry[]; clash: string[] }

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const dayNum = (d: string) => Number(d.slice(8))
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })

// Month grid: each day shows FOH and BOH people off (green approved, amber waiting).
// A red day = 2+ people off in the same department. Tap a day for the names.
export default function LeaveCalendar({ cells, today, typeNames, people = [] }: { cells: CalCell[]; today: string; typeNames: Record<string, string>; people?: { id: number; name: string; dept: string }[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null)
  const [, start] = useTransition()
  const [form, setForm] = useState({ personId: '', type: 'AL', end: '', reason: '' })
  const [asking, setAsking] = useState<number | null>(null)
  const run = (tag: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(tag); setMsg(null)
    start(async () => { const r = await fn(); setMsg(r); setBusy(null); if (r.ok) router.refresh() })
  }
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
              <div key={d} style={{ margin: '4px 0' }}>
                <p className="cap" style={{ margin: 0 }}><strong>{d}:</strong> {list.length ? '' : 'nobody off'}</p>
                {list.map(e => (
                  <div key={`${e.reqId}-${e.name}`}>
                  <div className="cal-entry">
                    <span>{e.personId ? <Link href={`/hr/person/${e.personId}`}>{e.name}</Link> : e.name} <span className="cap">({typeNames[e.type] ?? e.type}{e.status === 'pending' ? ', waiting' : ''})</span></span>
                    {e.reqId ? (
                      <button type="button" className="icon-btn" aria-label={`Remove ${e.name}'s leave`} disabled={!!busy} onClick={() => setAsking(e.reqId!)}>
                        <Trash2 size={15} strokeWidth={1.8} />
                      </button>
                    ) : null}
                  </div>
                  {e.reqId && asking === e.reqId ? (
                    <ConfirmRow text={`Remove ${e.name}'s leave? The whole leave goes (every day of it) and the days go back to their balance.`} action="Remove leave" busy={busy === `r${e.reqId}`}
                      onCancel={() => setAsking(null)} onConfirm={why => run(`r${e.reqId}`, async () => { const r = await adminRemoveLeave(e.reqId!, why); if (r.ok) setAsking(null); return r })} />
                  ) : null}
                  </div>
                ))}
              </div>
            )
          })}
          {people.length ? (
            <form className="cal-add" onSubmit={ev => { ev.preventDefault(); if (form.personId) run('add', () => adminAddLeave({ personId: Number(form.personId), type: form.type, start: sel.date, end: form.end || sel.date, reason: form.reason })) }}>
              <p className="cap" style={{ margin: '8px 0 4px' }}><strong>Add leave from this day</strong></p>
              <select className="login-input" value={form.personId} onChange={ev => setForm({ ...form, personId: ev.target.value })}>
                <option value="">Who?</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name} ({p.dept})</option>)}
              </select>
              <select className="login-input" value={form.type} onChange={ev => setForm({ ...form, type: ev.target.value })}>
                {['AL', 'CL', 'UPL', 'MC'].map(t => <option key={t} value={t}>{typeNames[t] ?? t}</option>)}
              </select>
              <label className="cap">Last day<input className="login-input" type="date" min={sel.date} value={form.end || sel.date} onChange={ev => setForm({ ...form, end: ev.target.value })} /></label>
              <input className="login-input" placeholder="Reason (optional)" value={form.reason} onChange={ev => setForm({ ...form, reason: ev.target.value })} />
              <button className="btn" type="submit" disabled={!form.personId || busy === 'add'}>{busy === 'add' ? <Spinner size={15} /> : null} Add</button>
            </form>
          ) : null}
          {msg ? <p className={msg.ok ? 'crew-ok' : 'login-error'} style={{ margin: '6px 0 0' }}>{msg.message}</p> : null}
        </div>
      ) : null}
    </>
  )
}
