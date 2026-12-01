'use client'
import { useState, useTransition } from 'react'
import { decideOvertime, publishWeek, saveShiftType, saveShopPin, setShift } from './actions'

export function ShiftPicker({ userId, day, value, codes, name }: { userId: number; day: string; value: string; codes: string[]; name: string }) {
  const [pending, start] = useTransition()
  return (
    <select
      className="team-shift"
      aria-label={`${name}, ${day}`}
      defaultValue={value}
      disabled={pending}
      onChange={e => {
        const code = e.target.value
        start(async () => { await setShift(userId, day, code) })
      }}
    >
      <option value="">Off</option>
      {codes.map(code => <option key={code} value={code}>{code}</option>)}
    </select>
  )
}

export function OvertimeButtons({ id }: { id: number }) {
  const [pending, start] = useTransition()
  return (
    <div className="btnrow">
      <button className="btn" type="button" disabled={pending} onClick={() => start(async () => { await decideOvertime(id, true) })}>Approve</button>
      <button className="btn ghost" type="button" disabled={pending} onClick={() => start(async () => { await decideOvertime(id, false) })}>Deny</button>
    </div>
  )
}

export type ShiftRow = { code: string; start: string; end: string; breakMinutes: number; start2: string; end2: string }

// Shifts: the list with an Edit button on each, and one form that adds a new shift or
// edits the one picked. Editing keeps past days on the old times (see saveShiftType).
export function ShiftManager({ shifts, owner }: { shifts: ShiftRow[]; owner: boolean }) {
  const [editing, setEditing] = useState<ShiftRow | null>(null)
  const [formKey, setFormKey] = useState(0)
  const pick = (s: ShiftRow | null) => { setEditing(s); setFormKey(k => k + 1); if (s) window.scrollTo({ top: 0, behavior: 'smooth' }) }
  return (
    <>
      {owner ? <ShiftForm key={formKey} initial={editing} onDone={() => pick(null)} /> : <p className="cap">Shift hours are set by the owners.</p>}
      <table className="tbl" style={{ maxWidth: 640 }}>
        <tbody>
          {shifts.map(s => (
            <tr key={s.code} className={editing?.code === s.code ? 'row-on' : undefined}>
              <td data-label="Shift">{s.code}</td>
              <td data-label="Hours">{s.start}–{s.end}{s.start2 ? `, ${s.start2}–${s.end2}` : ''}</td>
              <td data-label="Break">{s.start2 ? 'split shift' : s.breakMinutes ? `${s.breakMinutes} min break` : 'no break'}</td>
              {owner ? <td data-label=""><button type="button" className="btn ghost" onClick={() => pick(s)}>Edit</button></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

export function ShiftForm({ initial, onDone }: { initial: ShiftRow | null; onDone: () => void }) {
  const [code, setCode] = useState(initial?.code ?? '')
  const [start, setStart] = useState(initial?.start ?? '09:00')
  const [end, setEnd] = useState(initial?.end ?? '18:00')
  const [brk, setBrk] = useState(String(initial?.breakMinutes ?? 60))
  const [split, setSplit] = useState(Boolean(initial?.start2))
  const [start2, setStart2] = useState(initial?.start2 || '17:00')
  const [end2, setEnd2] = useState(initial?.end2 || '22:00')
  const [message, setMessage] = useState('')
  const [pending, run] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    run(async () => {
      const r = await saveShiftType(code, start, end, Number(brk || 0), split ? start2 : '', split ? end2 : '', initial?.code ?? '')
      setMessage(r.message)
      if (r.ok && initial) onDone()
    })
  }

  return (
    <form className="admin-card" onSubmit={submit}>
      <p className="rowlabel">{initial ? `Edit shift ${initial.code}` : 'Add a shift'}</p>
      <input className="login-input" placeholder="Code, e.g. F1" value={code} onChange={e => setCode(e.target.value)} />
      <input className="login-input" type="time" aria-label="Start" value={start} onChange={e => setStart(e.target.value)} style={{ marginTop: 10 }} />
      <input className="login-input" type="time" aria-label="End" value={end} onChange={e => setEnd(e.target.value)} style={{ marginTop: 10 }} />
      <label className="admin-tab" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={split} onChange={() => setSplit(s => !s)} /> Split shift (lunch and dinner blocks)
      </label>
      {split ? (
        <>
          <p className="cap" style={{ margin: '8px 0 0' }}>Second block. The break is the gap between the two blocks.</p>
          <input className="login-input" type="time" aria-label="Second block start" value={start2} onChange={e => setStart2(e.target.value)} style={{ marginTop: 6 }} />
          <input className="login-input" type="time" aria-label="Second block end" value={end2} onChange={e => setEnd2(e.target.value)} style={{ marginTop: 10 }} />
        </>
      ) : (
        <label className="cap" style={{ display: 'block', marginTop: 10 }}>Break (minutes, 0 for none)
          <input className="login-input" inputMode="numeric" value={brk} onChange={e => setBrk(e.target.value.replace(/\D/g, ''))} />
        </label>
      )}
      <p className="cap" style={{ margin: '8px 0 0' }}>
        {initial ? 'Days from today follow the new times. Days already worked keep the old times.' : 'The team clocks out for the break and back in with photos. Back more than 10 minutes late, you get a Telegram notice.'}
      </p>
      {message ? <p className="cap" style={{ margin: '10px 0 0' }}>{message}</p> : null}
      <div className="btnrow" style={{ marginTop: 12 }}>
        <button className="btn" type="submit" disabled={pending || !code}>{pending ? 'Saving…' : initial ? 'Save changes' : 'Add shift'}</button>
        {initial ? <button className="btn ghost" type="button" onClick={onDone}>Cancel</button> : null}
      </div>
    </form>
  )
}

export function PublishButton({ week, published }: { week: string; published: boolean }) {
  const [pending, run] = useTransition()
  const [msg, setMsg] = useState('')
  return (
    <span className="btnrow" style={{ alignItems: 'center' }}>
      <button className={`btn${published ? ' ghost' : ''}`} type="button" disabled={pending}
        onClick={() => {
          if (published && !confirm('Hide this week from the team again?')) return
          run(async () => setMsg((await publishWeek(week, !published)).message))
        }}>
        {pending ? 'Saving…' : published ? 'Unpublish' : 'Publish week'}
      </button>
      {msg ? <span className="cap">{msg}</span> : null}
    </span>
  )
}

export function PinForm({ saved }: { saved: { lat: number; lng: number; radius: number } | null }) {
  const [lat, setLat] = useState(saved ? String(saved.lat) : '')
  const [lng, setLng] = useState(saved ? String(saved.lng) : '')
  const [radius, setRadius] = useState(String(saved?.radius ?? 100))
  const [message, setMessage] = useState('')
  const [pending, run] = useTransition()

  function useHere() {
    navigator.geolocation?.getCurrentPosition(
      p => {
        setLat(String(p.coords.latitude))
        setLng(String(p.coords.longitude))
      },
      () => setMessage('Could not read this device\'s location.'),
      { enableHighAccuracy: true },
    )
  }

  return (
    <div className="admin-card">
      <p className="rowlabel">Shop pin</p>
      <p className="cap" style={{ margin: '0 0 10px' }}>Stand in the shop and tap the button, then save.</p>
      <button className="btn ghost" type="button" onClick={useHere}>Use my location</button>
      <input className="login-input" inputMode="decimal" placeholder="Latitude" value={lat} onChange={e => setLat(e.target.value)} style={{ marginTop: 10 }} />
      <input className="login-input" inputMode="decimal" placeholder="Longitude" value={lng} onChange={e => setLng(e.target.value)} style={{ marginTop: 10 }} />
      <input className="login-input" inputMode="numeric" placeholder="Allowed distance (metres)" value={radius} onChange={e => setRadius(e.target.value)} style={{ marginTop: 10 }} />
      {message ? <p className="cap" style={{ margin: '10px 0 0' }}>{message}</p> : null}
      <button className="btn" type="button" disabled={pending || !lat || !lng} style={{ marginTop: 12 }} onClick={() => run(async () => setMessage((await saveShopPin(Number(lat), Number(lng), Number(radius))).message))}>Save pin</button>
    </div>
  )
}

export function CopyReport({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button className="btn ghost" type="button" onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true) }}>
      {copied ? 'Copied' : 'Copy table for Google Sheets'}
    </button>
  )
}
