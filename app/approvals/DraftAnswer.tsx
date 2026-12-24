'use client'
import { useState, useTransition } from 'react'
import { answerDraft } from './questions'

type Choice = { value: string; label: string; top?: boolean; quick?: boolean }

// One waiting bill's question, answered from the app instead of Telegram. Short lists are
// buttons. Long lists (stock items, suppliers, categories) are a search box: best guesses
// show first, type a few letters to find any other, tap to answer.
type NewItem = { index: number; name: string; uom: string; price: number | null; section: string; sections: string[] }

export default function DraftAnswer({ id, ask, choices, newItem }: { id: number; ask: string; choices: Choice[]; newItem?: NewItem }) {
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: newItem?.name ?? '', section: newItem?.section ?? '', uom: newItem?.uom ?? '', price: newItem?.price != null ? String(newItem.price) : '', volume: '1' })
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }))
  const addNew = () => run(async () => {
    const price = Number(form.price)
    if (!form.name.trim() || !form.section || form.price.trim() === '' || !Number.isFinite(price)) { setMessage('Fill in the name, section and price.'); return }
    setMessage((await answerDraft(`smn:${id}:${newItem!.index}`, { ...form, price })).message)
  })
  const [message, setMessage] = useState('')
  const [pending, run] = useTransition()
  const send = (value: string) => run(async () => setMessage((await answerDraft(value)).message))

  const quick = choices.filter(c => c.quick)
  const rest = choices.filter(c => !c.quick)
  const searchable = rest.length > 6
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = words.length
    ? rest.filter(c => words.every(w => c.label.toLowerCase().includes(w))).slice(0, 12)
    : rest.filter(c => c.top).slice(0, 8)

  return (
    <div style={{ marginTop: 8 }}>
      <p className="cap" style={{ margin: '0 0 6px' }}>{ask}</p>
      {searchable ? (
        <>
          <input className="login-input" type="search" placeholder="Type to search, e.g. cabbage" value={q} autoComplete="off"
            onChange={e => setQ(e.target.value)} aria-label={`Search answers for bill ${id}`} />
          <p className="cap" style={{ margin: '6px 0 4px' }}>{words.length ? `${found.length ? 'Tap the right one' : 'No match. Try fewer letters.'}` : found.length ? 'Best guesses (or type to search all):' : 'Type to search.'}</p>
          <div className="chips">
            {found.map(c => <button key={c.value} type="button" className="chip" disabled={pending} onClick={() => send(c.value)}>{c.label}</button>)}
            {newItem && !adding ? <button type="button" className="chip new-item" disabled={pending} onClick={() => setAdding(true)}>➕ Not on the list: add new item</button> : null}
          </div>
        </>
      ) : null}
      {newItem && adding ? (
        <div className="new-item-form">
          <p className="cap" style={{ margin: 0 }}><strong>New stock item</strong> (added to the stock sheet, this month and later)</p>
          <label>Item name<input className="login-input" value={form.name} onChange={set('name')} maxLength={60} /></label>
          <label>Section
            <select className="login-input" value={form.section} onChange={set('section')}>
              <option value="">Pick a section</option>
              {newItem.sections.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <div className="new-item-row">
            <label>Unit<input className="login-input" value={form.uom} onChange={set('uom')} placeholder="CTN, KG, PKT" maxLength={12} /></label>
            <label>Pack size<input className="login-input" value={form.volume} onChange={set('volume')} maxLength={20} /></label>
            <label>Price (RM)<input className="login-input" inputMode="decimal" value={form.price} onChange={set('price')} /></label>
          </div>
          <div className="btnrow">
            <button type="button" className="btn" disabled={pending} onClick={addNew}>Add item and use it</button>
            <button type="button" className="btn ghost" disabled={pending} onClick={() => setAdding(false)}>Back</button>
          </div>
        </div>
      ) : null}
      <div className="btnrow wrap" style={{ marginTop: 8 }}>
        {(searchable ? quick : [...quick, ...rest]).map(c => (
          <button key={c.value} type="button" className={c.quick ? 'btn ghost' : 'btn'} disabled={pending} onClick={() => send(c.value)}>{c.label}</button>
        ))}
        <button className="btn ghost" type="button" disabled={pending} onClick={() => send(`smi:${id}:0:c`)}>Cancel bill</button>
      </div>
      {pending ? <p className="cap" style={{ margin: '6px 0 0' }}>Saving…</p> : null}
      {message ? <p className="cap" style={{ margin: '6px 0 0' }}>{message}</p> : null}
    </div>
  )
}
