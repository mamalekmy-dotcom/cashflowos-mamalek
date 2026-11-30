'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { approveCount, reopenCount, saveCount, setSectionCounter } from './actions'

export type Item = {
  row: number; name: string; section: string; price: number; open: number; bought: number
  qty: number | null; close: number | null; optional: boolean; flag: string | null; by: string | null
}

const rm = (n: number) => 'RM ' + n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const q = (n: number) => String(Math.round(n * 1000) / 1000)

function CountRow({ month, it, editable, onDone }: { month: string; it: Item; editable: boolean; onDone: (row: number, counted: boolean) => void }) {
  const [value, setValue] = useState(it.qty == null ? '' : q(it.qty))
  const [saved, setSaved] = useState(it.qty == null ? '' : q(it.qty))
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const save = () => {
    const v = value.trim()
    if (v === saved) return
    start(async () => {
      const r = await saveCount(month, it.row, it.name, it.section, v)
      setMsg(r.ok ? (v ? '✓' : '') : r.message)
      if (r.ok) { setSaved(v); onDone(it.row, v !== '') }
    })
  }
  const hint = [
    `Start ${q(it.open)}`,
    it.bought ? `bought ${q(it.bought)}` : null,
    it.close != null && it.qty == null ? `in sheet ${q(it.close)}` : null,
    `${rm(it.price)} each`,
  ].filter(Boolean).join(' · ')
  return (
    <div className={`cnt-row${it.flag ? ' flagged' : ''}`}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p className="doc-title">{it.name}</p>
        <p className="cap" style={{ margin: 0 }}>{hint}{it.by ? ` · by ${it.by}` : ''}</p>
        {it.flag ? <p className="cnt-flag">⚠ {it.flag}</p> : null}
        {msg && msg !== '✓' ? <p className="cnt-flag">{msg}</p> : null}
      </div>
      {editable ? (
        <span className="cnt-box">
          <input className="login-input cnt-qty" inputMode="decimal" placeholder="—" aria-label={`Count for ${it.name}`} value={value}
            onChange={e => setValue(e.target.value.replace(/[^\d.]/g, ''))} onBlur={save}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
          <span className="cnt-ok" aria-live="polite">{pending ? '…' : saved !== '' && saved === value.trim() ? '✓' : ''}</span>
        </span>
      ) : <span className="cnt-qty-ro">{it.qty != null ? q(it.qty) : it.close != null ? q(it.close) : '—'}</span>}
    </div>
  )
}

// The counting list: one card per section, items in sheet order. Items with nothing at
// the start and nothing bought are folded away (they close at 0 unless someone counts some).
export function CountList({ month, items, editable }: { month: string; items: Item[]; editable: boolean }) {
  const [done, setDone] = useState(() => new Set(items.filter(i => i.qty != null).map(i => i.row)))
  const onDone = (row: number, counted: boolean) => setDone(d => { const n = new Set(d); if (counted) n.add(row); else n.delete(row); return n })
  const sections = [...new Set(items.map(i => i.section))]
  const need = items.filter(i => !i.optional)
  const left = need.filter(i => !done.has(i.row)).length
  return (
    <>
      <p className="cnt-progress"><strong>{need.length - left} of {need.length}</strong> counted{left ? ` · ${left} to go` : ' · all done 🎉'}</p>
      {sections.map(s => {
        const mine = items.filter(i => i.section === s)
        const main = mine.filter(i => !i.optional)
        const rest = mine.filter(i => i.optional)
        const sLeft = main.filter(i => !done.has(i.row)).length
        return (
          <div className="card cnt-card" key={s}>
            <div className="card-head"><p className="card-title">{s}</p><span className={`pill ${sLeft ? 'pending' : 'done'}`}>{sLeft ? `${sLeft} left` : 'done'}</span></div>
            {main.map(it => <CountRow key={it.row} month={month} it={it} editable={editable} onDone={onDone} />)}
            {rest.length ? (
              <details className="cnt-more">
                <summary>{rest.length} item{rest.length > 1 ? 's' : ''} with nothing last month and nothing bought (count only if you see some)</summary>
                {rest.map(it => <CountRow key={it.row} month={month} it={it} editable={editable} onDone={onDone} />)}
              </details>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

export function SectionCounters({ sections, staff, owners }: { sections: string[]; staff: { id: number; name: string }[]; owners: Record<string, { id: number; name: string }[]> }) {
  const [on, setOn] = useState(() => new Set(Object.entries(owners).flatMap(([s, us]) => us.map(u => `${s}|${u.id}`))))
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  if (!staff.length) return <p className="cap">Nobody else has the Stock count tab yet. Tick <strong>Stock count</strong> for them in Team → Login &amp; access, then come back to give them sections.</p>
  return (
    <>
      {sections.map(s => (
        <div key={s} style={{ marginBottom: 10 }}>
          <p className="rowlabel" style={{ margin: '0 0 6px' }}>{s}</p>
          <div className="chips">
            {staff.map(u => {
              const k = `${s}|${u.id}`
              const isOn = on.has(k)
              return <button key={k} type="button" className={`chip${isOn ? ' on' : ''}`} disabled={pending} onClick={() => start(async () => {
                const r = await setSectionCounter(s, u.id, !isOn)
                setMsg(r.ok ? '' : r.message)
                if (r.ok) setOn(o => { const n = new Set(o); if (isOn) n.delete(k); else n.add(k); return n })
              })}>{isOn ? '✓ ' : ''}{u.name}</button>
            })}
          </div>
        </div>
      ))}
      {msg ? <p className="login-error">{msg}</p> : null}
    </>
  )
}

export function ApproveBar({ month, ready, closed }: { month: string; ready: boolean; closed: boolean }) {
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const router = useRouter()
  const run = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => { const r = await fn(); setMsg(r.message); if (r.ok) router.refresh() })
  return (
    <div>
      {closed
        ? <button type="button" className="btn ghost" disabled={pending} onClick={() => { if (confirm('Reopen this count? COGS for the month unlocks until you approve again.')) run(() => reopenCount(month)) }}>Reopen count</button>
        : <button type="button" className="btn" disabled={pending || !ready} onClick={() => { if (confirm('Approve? The counts go into the stock sheet CLOSING column and COGS for the month locks.')) run(() => approveCount(month)) }}>{pending ? 'Writing to the stock sheet…' : 'Approve count'}</button>}
      {msg ? <p className="cap" style={{ marginTop: 8 }}>{msg}</p> : null}
    </div>
  )
}
