import Link from 'next/link'
import { redirect } from 'next/navigation'
import { accessLevel } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import { rm, todayISO } from '@/lib/records'
import { closingValue, countMonthFor, finalQty, lastDayOf, loadCount, monthLabel, ymShift } from '@/lib/stock-count'
import { supabase } from '@/lib/supabase'
import { ApproveBar, CountList, SectionCounters, type Item } from './CountForms'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const toItem = (r: Item): Item => ({ row: r.row, name: r.name, section: r.section, price: r.price, open: r.open, bought: r.bought, qty: r.qty, close: r.close, optional: r.optional, flag: r.flag, by: r.by })

// Month-end closing count. Staff: their sections, on the last day of the month after
// closing. Owner: every section, who counts what, the flags, and Approve.
export default async function StockCount({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const owner = user.role === 'owner'
  const today = todayISO()
  const open = await countMonthFor(user.id, today)
  const asked = (await searchParams).m
  const month = owner && asked && /^\d{4}-\d{2}$/.test(asked) ? asked : open ?? (owner ? today.slice(0, 7) : null)

  if (!month) {
    return (
      <div className="doc-page">
        <h1 className="ph">Stock count</h1>
        <p className="cap">The month-end count opens on <strong>{dayText(lastDayOf(today.slice(0, 7)))}</strong> after closing. The bot will remind the team at 9pm.</p>
      </div>
    )
  }

  let data
  try { data = await loadCount(month) } catch (e) {
    return (
      <div className="doc-page">
        <h1 className="ph">Stock count · {monthLabel(month)}</h1>
        <p className="login-error">Couldn&apos;t read the stock sheet: {e instanceof Error ? e.message : 'unknown error'}</p>
      </div>
    )
  }

  // Staff see their sections; anyone with no section given sees every section.
  const given = data.sections.filter(s => (data.owners[s] ?? []).some(o => o.id === user.id))
  const mySections = owner || !given.length ? data.sections : given
  const items = data.rows.filter(r => mySections.includes(r.section)).map(toItem)
  const editable = !data.closed && (owner || open === month)
  const head = (
    <>
      <p className="rowlabel" style={{ marginBottom: 0 }}>Month-end closing</p>
      <h1 className="ph">Stock count · {monthLabel(month)}</h1>
    </>
  )

  if (!owner) {
    return (
      <div className="doc-page">
        {head}
        {data.closed ? <p className="cap">Approved, thank you. This count is closed.</p>
          : <p className="cap">Count what is on the shelf now, in the unit we buy it in (kg, pack, bottle). Half a pack = 0.5. Each number saves when you move to the next box; you can stop and carry on later.</p>}
        {items.length ? <CountList month={month} items={items} editable={editable} />
          : <p className="login-error">Nothing to count yet.</p>}
      </div>
    )
  }

  // Owner view.
  const need = data.rows.filter(r => !r.optional)
  const counted = need.filter(r => r.qty != null).length
  const missing = data.rows.filter(r => finalQty(r) == null)
  const flagged = data.rows.filter(r => r.flag)
  const { data: people } = await supabase.from('app_users').select('id, name, role, extra_tabs').eq('active', true).neq('role', 'owner').order('name')
  const staff = ((people ?? []) as any[]).filter(p => accessLevel({ role: p.role, extra_tabs: p.extra_tabs ?? [] }, '/count')).map(p => ({ id: Number(p.id), name: String(p.name) }))
  const bySection = data.sections.map(s => ({ s, left: missing.filter(r => r.section === s).length, who: (data.owners[s] ?? []).map(o => o.name) }))

  return (
    <div className="doc-page">
      {head}
      <div className="chips" style={{ margin: '6px 0 12px' }}>
        <Link className="chip" href={`/count?m=${ymShift(month, -1)}`}>← {monthLabel(ymShift(month, -1))}</Link>
        {month !== (open ?? today.slice(0, 7)) ? <Link className="chip" href="/count">Current count</Link> : null}
      </div>

      <div className="grid" style={{ marginBottom: 14 }}>
        <div className="stat"><p className="l">Counted</p><p className="v">{counted}/{need.length}</p><p className="s">{data.rows.length - need.length} items had nothing</p></div>
        <div className={`stat${flagged.length ? ' yes' : ''}`}><p className="l">Flagged</p><p className="v">{flagged.length}</p><p className="s">check before approving</p></div>
        <div className="stat"><p className="l">Closing stock</p><p className="v">{rm(closingValue(data.rows))}</p><p className="s">at sheet prices</p></div>
        <div className="stat"><p className="l">Status</p><p className="v">{data.closed ? 'Approved' : missing.length ? 'Counting' : 'Ready'}</p><p className="s">{data.closed ? `${data.closed.by ?? ''} ${dayText(data.closed.at.slice(0, 10))}` : `${data.tab} tab`}</p></div>
      </div>

      <div className="card">
        <div className="card-head"><p className="card-title">{data.closed ? 'Approved' : 'Approve'}</p></div>
        {data.closed
          ? <p className="cap">Written to the stock sheet. COGS for {monthLabel(month)} is locked. Reopen only to fix a number.</p>
          : missing.length
            ? <p className="cap">{missing.length} item{missing.length > 1 ? 's' : ''} still to count: {bySection.filter(b => b.left).map(b => `${b.s} ${b.left}${b.who.length ? ` (${b.who.join(', ')})` : ''}`).join(' · ')}</p>
            : <p className="cap">Everything is counted.{flagged.length ? ` Check the ${flagged.length} flagged item${flagged.length > 1 ? 's' : ''} below, fix any number, then approve.` : ' Approve to write it into the stock sheet.'}</p>}
        <ApproveBar month={month} ready={!missing.length} closed={!!data.closed} />
      </div>

      {flagged.length ? (
        <div className="card">
          <div className="card-head"><p className="card-title">⚠ Flagged · {flagged.length}</p></div>
          <p className="cap" style={{ marginTop: 0 }}>Far from what we expected (opening + bought − usual use). Recount or correct here.</p>
          <CountList month={month} items={flagged.map(toItem)} editable={editable} />
        </div>
      ) : null}

      <div className="card">
        <div className="card-head"><p className="card-title">Who counts what</p></div>
        <p className="cap" style={{ marginTop: 0 }}>Everyone with Stock count sees all sections. To split the work, tap names under a section: they then see only the sections you gave them.</p>
        <SectionCounters sections={data.sections} staff={staff} owners={data.owners} />
      </div>

      <p className="rowlabel" style={{ margin: '18px 0 8px' }}>All items</p>
      <CountList month={month} items={items} editable={editable} />
    </div>
  )
}
