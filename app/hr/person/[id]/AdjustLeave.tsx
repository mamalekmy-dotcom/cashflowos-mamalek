'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarPlus, Pencil, PlusCircle, Trash2 } from 'lucide-react'
import { adminAddLeave, adminAdjustDays, adminEditLeave, adminRemoveLeave } from '../../actions'
import { Spinner } from '../../../_components/PendingIcon'
import ConfirmRow from '../../../_components/ConfirmRow'

export type AdminReq = { id: number; type: string; typeName: string; start: string; end: string; days: number; status: string; reason: string; note: string; by: string; addedBy: string }
export type AdminAdj = { id: number; type: string; delta: number; kind: string; note: string; when: string; by: string }
type Res = { ok: boolean; message: string }

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const PILL: Record<string, string> = { pending: 'pending', approved: 'approved', rejected: 'rejected', cancelled: 'nurture' }

export default function AdjustLeave({ personId, name, today, types, list, adj }: { personId: number; name: string; today: string; types: { code: string; name: string }[]; list: AdminReq[]; adj: AdminAdj[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<Res | null>(null)
  const [, start] = useTransition()
  const run = (tag: string, fn: () => Promise<Res>, after?: () => void) => {
    setBusy(tag); setMsg(null)
    start(async () => { const r = await fn(); setMsg(r); setBusy(null); if (r.ok) { after?.(); router.refresh() } })
  }
  const [add, setAdd] = useState({ type: 'AL', start: today, end: today, reason: '' })
  const [adjust, setAdjust] = useState({ type: 'CL', delta: '1', note: '' })
  const [editing, setEditing] = useState<{ id: number; start: string; end: string; note: string } | null>(null)
  const [asking, setAsking] = useState<number | null>(null)
  const typeSelect = (value: string, onChange: (v: string) => void) => (
    <select className="login-input" value={value} onChange={e => onChange(e.target.value)}>{types.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
  )

  return (
    <>
      {msg ? <p className={msg.ok ? 'crew-ok' : 'login-error'}>{msg.message}</p> : null}
      <div className="adj-grid">
        <form className="admin-card" onSubmit={e => { e.preventDefault(); run('add', () => adminAddLeave({ personId, ...add }), () => setAdd({ ...add, reason: '' })) }}>
          <p className="rowlabel"><CalendarPlus size={16} strokeWidth={1.8} aria-hidden="true" style={{ verticalAlign: -3 }} /> Add leave for {name}</p>
          {typeSelect(add.type, v => setAdd({ ...add, type: v }))}
          <div className="crew-two" style={{ marginTop: 8 }}>
            <label className="cap">First day<input className="login-input" type="date" value={add.start} onChange={e => setAdd({ ...add, start: e.target.value, end: add.end < e.target.value ? e.target.value : add.end })} /></label>
            <label className="cap">Last day<input className="login-input" type="date" min={add.start} value={add.end} onChange={e => setAdd({ ...add, end: e.target.value })} /></label>
          </div>
          <input className="login-input" placeholder="Reason, e.g. told me on WhatsApp" value={add.reason} onChange={e => setAdd({ ...add, reason: e.target.value })} style={{ marginTop: 8 }} />
          <p className="cap" style={{ margin: '6px 0 0' }}>Approved straight away. Past dates are fine.</p>
          <button className="btn" type="submit" disabled={busy === 'add'} style={{ marginTop: 10 }}>{busy === 'add' ? <Spinner size={15} /> : null} Add leave</button>
        </form>

        <form className="admin-card" onSubmit={e => { e.preventDefault(); run('adj', () => adminAdjustDays(personId, adjust.type, Number(adjust.delta), adjust.note), () => setAdjust({ ...adjust, note: '' })) }}>
          <p className="rowlabel"><PlusCircle size={16} strokeWidth={1.8} aria-hidden="true" style={{ verticalAlign: -3 }} /> Add or take away days</p>
          {typeSelect(adjust.type, v => setAdjust({ ...adjust, type: v }))}
          <label className="cap" style={{ display: 'block', marginTop: 8 }}>Days (use minus to take away, e.g. -1)
            <input className="login-input" inputMode="decimal" value={adjust.delta} onChange={e => setAdjust({ ...adjust, delta: e.target.value.replace(/[^\d.-]/g, '') })} />
          </label>
          <input className="login-input" placeholder="Reason, e.g. worked public holiday 25 Dec" value={adjust.note} onChange={e => setAdjust({ ...adjust, note: e.target.value })} style={{ marginTop: 8 }} />
          <button className="btn" type="submit" disabled={busy === 'adj'} style={{ marginTop: 10 }}>{busy === 'adj' ? <Spinner size={15} /> : null} Save</button>
        </form>
      </div>

      <p className="rowlabel" style={{ margin: '18px 0 8px' }}>Leave this year</p>
      {list.length ? list.map(r => (
        <div key={r.id} className="sb-card adj-row">
          {editing?.id === r.id ? (
            <form className="adj-edit" onSubmit={e => { e.preventDefault(); run(`e${r.id}`, () => adminEditLeave(r.id, editing.start, editing.end, editing.note), () => setEditing(null)) }}>
              <div className="crew-two">
                <label className="cap">First day<input className="login-input" type="date" value={editing.start} onChange={e => setEditing({ ...editing, start: e.target.value })} /></label>
                <label className="cap">Last day<input className="login-input" type="date" min={editing.start} value={editing.end} onChange={e => setEditing({ ...editing, end: e.target.value })} /></label>
              </div>
              <input className="login-input" placeholder="Reason (optional)" value={editing.note} onChange={e => setEditing({ ...editing, note: e.target.value })} style={{ marginTop: 8 }} />
              <div className="btnrow" style={{ marginTop: 8 }}>
                <button className="btn" type="submit" disabled={busy === `e${r.id}`}>{busy === `e${r.id}` ? <Spinner size={15} /> : null} Save dates</button>
                <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <span style={{ flex: 1 }}>
                <span className="doc-title" style={{ display: 'block' }}>{r.start === r.end ? day(r.start) : `${day(r.start)} – ${day(r.end)}`} · {r.days} day{r.days === 1 ? '' : 's'}</span>
                <span className="cap">{r.typeName}{r.reason && !r.reason.startsWith('Imported') ? ` · ${r.reason}` : ''}{r.by ? ` · ${r.status} by ${r.by}` : ''}{r.note && r.status === 'cancelled' ? ` · ${r.note}` : ''}</span>
              </span>
              <span className={`pill ${PILL[r.status] ?? ''}`}>{r.status}</span>
              {r.status === 'approved' || r.status === 'pending' ? (
                <span className="le-btns">
                  <button type="button" className="icon-btn" aria-label="Change dates" onClick={() => setEditing({ id: r.id, start: r.start, end: r.end, note: '' })}><Pencil size={16} strokeWidth={1.8} /></button>
                  <button type="button" className="icon-btn" aria-label="Remove" disabled={!!busy} onClick={() => setAsking(r.id)}>
                    <Trash2 size={16} strokeWidth={1.8} />
                  </button>
                </span>
              ) : null}
              {asking === r.id ? (
                <div style={{ flexBasis: '100%' }}>
                  <ConfirmRow text={`Remove this leave (${r.days} day${r.days === 1 ? '' : 's'})? The days go back to ${name}'s balance.`} action="Remove leave" busy={busy === `r${r.id}`}
                    onCancel={() => setAsking(null)} onConfirm={why => run(`r${r.id}`, () => adminRemoveLeave(r.id, why), () => setAsking(null))} />
                </div>
              ) : null}
            </>
          )}
        </div>
      )) : <p className="cap">No leave this year.</p>}

      {adj.length ? (
        <>
          <p className="rowlabel" style={{ margin: '18px 0 8px' }}>Days given or taken away</p>
          {adj.map(a => (
            <div key={a.id} className="sb-card adj-row">
              <span style={{ flex: 1 }}>
                <span className="doc-title" style={{ display: 'block' }}>{a.delta > 0 ? '+' : ''}{a.delta} {a.type}{a.kind === 'entitlement' ? ' (yearly entitlement)' : ''}</span>
                <span className="cap">{a.note}{a.by ? ` · by ${a.by}` : ''} · {a.when}</span>
              </span>
            </div>
          ))}
        </>
      ) : null}
    </>
  )
}
