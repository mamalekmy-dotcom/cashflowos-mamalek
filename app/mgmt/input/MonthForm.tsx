'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveMonthForm } from '../actions'
import { Spinner } from '../../_components/PendingIcon'

export type FormLine = { id: number; name: string; link: string | null; value: string; hint: string }
export type FormGroup = { key: string; label: string; lines: FormLine[] }
export type SalesField = { key: string; label: string; auto: string; value: string }

export default function MonthForm({ month, groups, sales }: { month: string; groups: FormGroup[]; sales: SalesField[] }) {
  const [vals, setVals] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {}
    for (const g of groups) for (const l of g.lines) v[`l${l.id}`] = l.value
    for (const s of sales) v[`s_${s.key}`] = s.value
    return v
  })
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null)
  const [pending, start] = useTransition()
  const router = useRouter()
  const set = (k: string, v: string) => setVals(x => ({ ...x, [k]: v.replace(/[^\d.,-]/g, '') }))

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const lines = groups.flatMap(g => g.lines)
    start(async () => {
      const r = await saveMonthForm(month, {
        lines: lines.filter(l => !l.link).map(l => ({ id: l.id, amount: vals[`l${l.id}`] ?? '' })),
        labour: vals[`l${lines.find(l => l.link === 'labour')?.id}`] ?? '',
        rent: vals[`l${lines.find(l => l.link === 'rent')?.id}`] ?? '',
        sales: Object.fromEntries(sales.map(s => [s.key, vals[`s_${s.key}`] ?? ''])),
      })
      setMsg(r)
      if (r.ok) router.refresh()
    })
  }

  const field = (k: string, label: string, placeholder: string, hint?: string) => (
    <label key={k} className="mf-row">
      <span className="mf-label">{label}{hint ? <small>{hint}</small> : null}</span>
      <input className="login-input mf-input" inputMode="decimal" placeholder={placeholder} value={vals[k] ?? ''} onChange={e => set(k, e.target.value)} />
    </label>
  )

  return (
    <form onSubmit={submit}>
      <section className="admin-card">
        <p className="rowlabel">01 · Sales</p>
        {sales.slice(0, 10).map(s => field(`s_${s.key}`, s.label, s.auto || '0.00'))}
      </section>
      <section className="admin-card">
        <p className="rowlabel">02 · COGS (food cost)</p>
        {sales.slice(10).map(s => field(`s_${s.key}`, s.label, s.auto || '0.00'))}
      </section>
      {groups.map((g, i) => (
        <section key={g.key} className="admin-card">
          <p className="rowlabel">{String(i + 3).padStart(2, '0')} · {g.label}</p>
          {g.lines.map(l => field(`l${l.id}`, l.name, '0.00', l.link === 'labour' ? 'also the FLR salaries' : l.link === 'rent' ? 'also the FLR rent' : l.hint))}
        </section>
      ))}
      <div className="mf-save">
        {msg ? <span className={msg.ok ? 'crew-ok' : 'login-error'}>{msg.message}</span> : null}
        <button className="btn" type="submit" disabled={pending}>{pending ? <><Spinner size={15} /> Saving…</> : 'Save month'}</button>
      </div>
    </form>
  )
}
