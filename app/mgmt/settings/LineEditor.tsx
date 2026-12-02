'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { addLine, moveLine, removeLine, updateLine } from '../actions'
import { Spinner } from '../../_components/PendingIcon'

type Line = { id: number; name: string; grp: string; carry: boolean; link: string | null }
type Group = { key: string; label: string }

export default function LineEditor({ groups, lines }: { groups: Group[]; lines: Line[] }) {
  const [editing, setEditing] = useState<number | null>(null)
  const [draft, setDraft] = useState<{ name: string; grp: string; carry: boolean }>({ name: '', grp: 'operating', carry: false })
  const [adding, setAdding] = useState<{ name: string; grp: string; carry: boolean }>({ name: '', grp: 'operating', carry: false })
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [, start] = useTransition()
  const router = useRouter()
  const run = (tag: string, fn: () => Promise<{ ok: boolean; message: string }>, after?: () => void) => {
    setBusy(tag)
    start(async () => {
      const r = await fn()
      setMsg(r.message)
      setBusy(null)
      if (r.ok) { after?.(); router.refresh() }
    })
  }
  const groupSelect = (value: string, onChange: (v: string) => void) => (
    <select className="login-input" value={value} onChange={e => onChange(e.target.value)} style={{ maxWidth: 200 }}>
      {groups.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
    </select>
  )

  return (
    <>
      <form className="admin-card" onSubmit={e => { e.preventDefault(); run('add', () => addLine(adding.name, adding.grp, adding.carry), () => setAdding({ name: '', grp: adding.grp, carry: false })) }}>
        <p className="rowlabel">Add a line</p>
        <div className="btnrow" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="login-input" placeholder="Name, e.g. TikTok ads" value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} style={{ maxWidth: 260 }} />
          {groupSelect(adding.grp, v => setAdding({ ...adding, grp: v }))}
          <label className="cap"><input type="checkbox" checked={adding.carry} onChange={e => setAdding({ ...adding, carry: e.target.checked })} /> Fixed (copies last month)</label>
          <button className="btn" type="submit" disabled={!adding.name.trim() || busy === 'add'}>{busy === 'add' ? <Spinner size={15} /> : <Plus size={16} strokeWidth={2} aria-hidden="true" />} Add</button>
        </div>
      </form>
      {msg ? <p className="cap">{msg}</p> : null}

      {groups.map(g => {
        const list = lines.filter(l => l.grp === g.key)
        return (
          <section key={g.key} className="admin-card">
            <p className="rowlabel">{g.label}</p>
            {list.length ? list.map((l, i) => editing === l.id ? (
              <div key={l.id} className="le-row editing">
                <input className="login-input" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} style={{ maxWidth: 260 }} />
                {groupSelect(draft.grp, v => setDraft({ ...draft, grp: v }))}
                <label className="cap"><input type="checkbox" checked={draft.carry} onChange={e => setDraft({ ...draft, carry: e.target.checked })} /> Fixed</label>
                <button className="btn" type="button" disabled={busy === `s${l.id}`} onClick={() => run(`s${l.id}`, () => updateLine(l.id, draft), () => setEditing(null))}>{busy === `s${l.id}` ? <Spinner size={15} /> : null} Save</button>
                <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            ) : (
              <div key={l.id} className="le-row">
                <span className="le-name">{l.name}{l.carry ? <span className="pill">fixed</span> : null}{l.link ? <span className="pill">FLR</span> : null}</span>
                <span className="le-btns">
                  <button type="button" className="icon-btn" aria-label={`Move ${l.name} up`} disabled={i === 0 || !!busy} onClick={() => run(`u${l.id}`, () => moveLine(l.id, -1))}>{busy === `u${l.id}` ? <Spinner size={14} /> : <ArrowUp size={16} strokeWidth={1.8} />}</button>
                  <button type="button" className="icon-btn" aria-label={`Move ${l.name} down`} disabled={i === list.length - 1 || !!busy} onClick={() => run(`d${l.id}`, () => moveLine(l.id, 1))}>{busy === `d${l.id}` ? <Spinner size={14} /> : <ArrowDown size={16} strokeWidth={1.8} />}</button>
                  <button type="button" className="icon-btn" aria-label={`Edit ${l.name}`} onClick={() => { setEditing(l.id); setDraft({ name: l.name, grp: l.grp, carry: l.carry }) }}><Pencil size={16} strokeWidth={1.8} /></button>
                  {l.link ? null : (
                    <button type="button" className="icon-btn" aria-label={`Remove ${l.name}`} disabled={!!busy}
                      onClick={() => { if (confirm(`Remove "${l.name}" from the report? Months that used it keep their amounts.`)) run(`r${l.id}`, () => removeLine(l.id)) }}>
                      {busy === `r${l.id}` ? <Spinner size={14} /> : <Trash2 size={16} strokeWidth={1.8} />}
                    </button>
                  )}
                </span>
              </div>
            )) : <p className="cap">No lines yet.</p>}
          </section>
        )
      })}
    </>
  )
}
