import Link from 'next/link'
import { requireManager, mayDecideLeave } from '@/lib/hr/guard'
import { isHR } from '@/lib/hr/rules'
import { clashesOf, monthCalendar, people, requestsBetween, teamBalances, DEPTS } from '@/lib/hr/leave-board'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import { CancelButton, DecideButtons } from './HRControls'
import LeaveCalendar, { type CalCell } from './LeaveCalendar'

export const dynamic = 'force-dynamic'

const ymShift = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7) }
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const span = (a: string, b: string) => (a === b ? day(a) : `${day(a)} – ${day(b)}`)
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

// Leave: one place for HR (leave) and Leave approvals. Calendar by department with the
// clash rule (max 1 per department per day), everyone's balance, and requests to decide.
export default async function Leave({ searchParams }: { searchParams: Promise<{ tab?: string; m?: string }> }) {
  const ctx = await requireManager()
  const hr = isHR(ctx.viewer)
  const sp = await searchParams
  const today = todayISO()
  const tab = ['calendar', 'team', 'approve'].includes(sp.tab ?? '') ? sp.tab! : 'calendar'
  const month = /^\d{4}-\d{2}$/.test(sp.m ?? '') ? sp.m! : today.slice(0, 7)

  const [ppl, live, { data: types }] = await Promise.all([
    people(),
    requestsBetween(addDays(today, -400), addDays(today, 400)),
    supabase.from('hr_leave_types').select('code, name'),
  ])
  const typeNames = Object.fromEntries(((types ?? []) as any[]).map(t => [t.code, t.name]))
  const name = (id: number) => ppl.find(p => p.id === id)?.name ?? `#${id}`
  const dept = (id: number) => ppl.find(p => p.id === id)?.dept ?? ''
  const waiting = live.filter(r => r.status === 'pending' && mayDecideLeave(ctx, r.personId))
  const clashText = (r: (typeof live)[number]) => {
    const c = clashesOf(r, live, ppl)
    return c.length ? `Clashes with ${c.map(x => `${x.name} (${x.status === 'approved' ? 'off' : 'also asking'} ${[...new Set(x.dates)].map(day).join(', ')})`).join('; ')}` : ''
  }

  const tabs: [string, string][] = [['calendar', 'Calendar'], ['team', 'Team'], ['approve', `To approve${waiting.length ? ` · ${waiting.length}` : ''}`]]

  return (
    <div className="doc-page">
      <div className="card-head">
        <h1 className="ph">Leave</h1>
        {hr ? <Link href="/hr/settings" className="btn ghost">Settings</Link> : null}
      </div>
      <p className="cap">Rule: max 1 person off per department per day (FOH, BOH). A 2nd can still apply; it&apos;s flagged as a clash.</p>
      <div className="sb-tabs" role="tablist" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {tabs.map(([k, l]) => <Link key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} href={`/hr?tab=${k}${k === 'calendar' ? `&m=${month}` : ''}`}>{l}</Link>)}
      </div>

      {tab === 'calendar' ? await CalendarTab({ month, today, typeNames, live, ppl }) : null}
      {tab === 'team' ? await TeamTab({ today }) : null}
      {tab === 'approve' ? (
        <>
          {waiting.length ? waiting.map(r => {
            const c = clashText(r)
            return (
              <div className={`admin-card${c ? ' lc-clash-card' : ''}`} key={r.id}>
                <p className="rowlabel" style={{ marginBottom: 2 }}>{name(r.personId)} · {dept(r.personId)} · {typeNames[r.type] ?? r.type}</p>
                <p className="cap" style={{ margin: 0 }}>{span(r.start, r.end)} · {r.days} day{r.days === 1 ? '' : 's'}{r.reason ? ` · ${r.reason}` : ''}</p>
                <p className={c ? 'login-error' : 'cap'} style={{ margin: '6px 0 10px' }}>{c ? c : `No clash in ${dept(r.personId)}.`}</p>
                <DecideButtons id={r.id} version={r.version} clash={c || undefined} />
              </div>
            )
          }) : <p className="cap">Nothing waiting.</p>}
          <p className="rowlabel" style={{ marginTop: 18 }}>Approved, coming up</p>
          {live.filter(r => r.status === 'approved' && r.end >= today).slice(0, 30).map(r => (
            <div className="admin-card" key={r.id}>
              <p className="rowlabel" style={{ marginBottom: 2 }}>{name(r.personId)} · {dept(r.personId)} · {typeNames[r.type] ?? r.type}</p>
              <p className="cap" style={{ margin: '0 0 10px' }}>{span(r.start, r.end)} · {r.days} day{r.days === 1 ? '' : 's'}</p>
              {mayDecideLeave(ctx, r.personId) ? <CancelButton id={r.id} version={r.version} label="Cancel and give days back" /> : null}
            </div>
          ))}
        </>
      ) : null}
    </div>
  )
}

async function CalendarTab({ month, today, typeNames, live, ppl }: {
  month: string; today: string; typeNames: Record<string, string>
  live: Awaited<ReturnType<typeof requestsBetween>>; ppl: Awaited<ReturnType<typeof people>>
}) {
  const { days } = await monthCalendar(month)
  const cells: CalCell[] = days.map(d => ({
    date: d.date, clash: d.clash,
    foh: d.byDept.FOH.map(e => ({ name: e.name, status: e.status, type: e.type, personId: e.personId, reqId: e.reqId })),
    boh: d.byDept.BOH.map(e => ({ name: e.name, status: e.status, type: e.type, personId: e.personId, reqId: e.reqId })),
    other: d.byDept.Other.map(e => ({ name: e.name, status: e.status, type: e.type, personId: e.personId, reqId: e.reqId })),
  }))
  // Clashes coming up (next 60 days), whatever month is shown.
  const ahead = live.filter(r => r.end >= today && r.start <= addDays(today, 60))
  const seen = new Set<string>()
  const upcoming: string[] = []
  for (const r of ahead) for (const c of clashesOf(r, ahead, ppl)) {
    const key = [r.personId, c.personId].sort().join('-') + c.dates[0]
    if (seen.has(key)) continue
    seen.add(key)
    const me = ppl.find(p => p.id === r.personId)
    upcoming.push(`${[...new Set(c.dates)].map(day).join(', ')}: ${me?.name} + ${c.name} (${me?.dept})`)
  }
  return (
    <>
      <div className="card-head" style={{ margin: '4px 0 10px' }}>
        <Link className="btn ghost" href={`/hr?tab=calendar&m=${ymShift(month, -1)}`}>‹</Link>
        <strong>{monthName(month)}</strong>
        <Link className="btn ghost" href={`/hr?tab=calendar&m=${ymShift(month, 1)}`}>›</Link>
      </div>
      <LeaveCalendar cells={cells} today={today} typeNames={typeNames} people={ppl.map(p => ({ id: p.id, name: p.name, dept: p.dept }))} />
      <p className="rowlabel" style={{ marginTop: 16 }}>Clashes in the next 60 days</p>
      {upcoming.length ? upcoming.map(u => <p key={u} className="login-error" style={{ margin: '4px 0' }}>{u}</p>) : <p className="cap">None. {DEPTS.join(' and ')} each have at most 1 person off per day.</p>}
    </>
  )
}

async function TeamTab({ today }: { today: string }) {
  const year = Number(today.slice(0, 4))
  const rows = await teamBalances(year, today)
  const groups = ['FOH', 'BOH', 'Other'].map(d => ({ d, list: rows.filter(r => r.person.dept === d).sort((a, b) => (b.left ?? -1) - (a.left ?? -1)) })).filter(g => g.list.length)
  return (
    <>
      <p className="cap">Annual leave {year}. Fresh every 1 Jan, no carry forward. Sorted by most days left.</p>
      {groups.map(g => (
        <div key={g.d} className="card" style={{ padding: '14px 16px' }}>
          <p className="card-title">{g.d} · {g.list.length}</p>
          <table className="tbl">
            <thead><tr><th>Name</th><th>Entitled</th><th>Taken</th><th>Waiting</th><th>Left</th><th>Next off</th><th></th></tr></thead>
            <tbody>
              {g.list.map(r => (
                <tr key={r.person.id}>
                  <td data-label="Name"><Link href={`/people/${r.person.id}?tab=leave`}>{r.person.name}</Link></td>
                  <td data-label="Entitled">{r.entitled ?? '—'}</td>
                  <td data-label="Taken">{r.taken}</td>
                  <td data-label="Waiting">{r.waiting || ''}</td>
                  <td data-label="Left"><strong>{r.left ?? '—'}</strong></td>
                  <td data-label="Next off">{r.nextOff ? day(r.nextOff) : ''}</td>
                  <td data-label=""><Link className="btn ghost" href={`/hr/person/${r.person.id}`}>Adjust</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  )
}
