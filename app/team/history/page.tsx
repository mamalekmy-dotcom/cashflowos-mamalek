import Link from 'next/link'
import { Download } from 'lucide-react'
import { requireTab } from '@/lib/auth'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import { addDays, clockHistory, MAX_DAYS, rangeOf } from '@/lib/clock-history'

export const dynamic = 'force-dynamic'

const SIGNED_URL_SECONDS = 3600
const SHOW_MAX = 300 // punches listed (with photos) at once; the download has them all
const timeOf = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit' })
const dayOf = (at: string) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
const dayTitle = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const hours = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
const KIND: Record<string, string> = { in: 'In', out: 'Out', break_out: 'Break start', break_in: 'Back from break' }

const mondayOf = (d: string) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10) }
const monthEnd = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10)
const prevYm = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}` }

// Every punch from one date to another, grouped by day, with the selfie and outlet photo,
// and each person's totals for the range at the top. Selfie links last an hour.
export default async function ClockHistory({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; day?: string; person?: string }> }) {
  await requireTab('/team')
  const asked = await searchParams
  const today = todayISO()
  const { from, to } = rangeOf(asked.from ?? asked.day, asked.to ?? asked.day, today)
  const person = /^\d+$/.test(asked.person ?? '') ? Number(asked.person) : null
  const h = await clockHistory(from, to, person)

  const shown = h.rows.slice(0, SHOW_MAX)
  const paths = shown.flatMap(r => [r.photo_path, r.shop_photo_path]).filter((p): p is string => !!p)
  const { data: signed } = paths.length ? await supabase.storage.from('vault').createSignedUrls(paths, SIGNED_URL_SECONDS) : { data: [] }
  const photoUrl = (path: string | null) => signed?.find(s => s.path === path)?.signedUrl ?? null

  const q = (a: string, b: string) => `/team/history?from=${a}&to=${b}${person ? `&person=${person}` : ''}`
  const ym = today.slice(0, 7)
  const quick: [string, string, string][] = [
    ['Today', today, today],
    ['Yesterday', addDays(today, -1), addDays(today, -1)],
    ['This week', mondayOf(today), today],
    ['Last week', addDays(mondayOf(today), -7), addDays(mondayOf(today), -1)],
    ['This month', `${ym}-01`, today],
    ['Last month', `${prevYm(ym)}-01`, monthEnd(prevYm(ym))],
  ]
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const byDay = new Map<string, typeof shown>()
  for (const r of shown) { const d = dayOf(r.punched_at); byDay.set(d, [...(byDay.get(d) ?? []), r]) }

  return (
    <>
      <h1 className="ph">Clock history</h1>
      <p className="cap">{from === to ? dayTitle(from) : `${dayTitle(from)} to ${dayTitle(to)} (${span} days)`} · {h.rows.length} punches{person ? ` · ${h.nameOf(person)}` : ''}</p>

      <div className="chips" style={{ margin: '10px 0' }}>
        {quick.map(([label, a, b]) => (
          <Link key={label} href={q(a, b)} className={`btn ${a === from && b === to ? '' : 'ghost'}`}>{label}</Link>
        ))}
      </div>

      <form method="get" className="btnrow" style={{ flexWrap: 'wrap', marginBottom: 16, alignItems: 'flex-end' }}>
        <label className="cap">From<input className="login-input" type="date" name="from" defaultValue={from} max={today} style={{ maxWidth: 170 }} /></label>
        <label className="cap">To<input className="login-input" type="date" name="to" defaultValue={to} max={today} style={{ maxWidth: 170 }} /></label>
        <label className="cap">Person
          <select className="login-input" name="person" defaultValue={person ?? ''} style={{ maxWidth: 220 }}>
            <option value="">Everyone</option>
            {h.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Show</button>
        <a className="btn ghost" href={`/team/history/export?from=${from}&to=${to}${person ? `&person=${person}` : ''}`}>
          <Download size={16} strokeWidth={1.8} aria-hidden="true" style={{ verticalAlign: -3 }} /> Download Excel
        </a>
      </form>
      <p className="cap" style={{ marginTop: -8 }}>Up to {MAX_DAYS} days at a time.</p>

      {h.totals.length ? (
        <>
          <p className="rowlabel" style={{ margin: '14px 0 8px' }}>Totals for this range</p>
          <table className="tbl">
            <thead><tr><th>Person</th><th>Days</th><th>Hours</th><th>OT approved</th><th>Check</th></tr></thead>
            <tbody>
              {h.totals.map(t => (
                <tr key={t.id}>
                  <td data-label="Person"><Link href={q(from, to).replace(/&person=\d+/, '') + `&person=${t.id}`}>{t.name}</Link>{t.staffNo ? ` · ${t.staffNo}` : ''}</td>
                  <td data-label="Days">{t.days}</td>
                  <td data-label="Hours">{hours(t.minutes)}</td>
                  <td data-label="OT approved">{t.ot ? `${t.ot}h` : '–'}</td>
                  <td data-label="Check">{t.checks.join(' · ') || 'OK'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {shown.length ? [...byDay].map(([day, rows]) => (
        <section key={day}>
          <p className="rowlabel" style={{ margin: '18px 0 8px' }}>{dayTitle(day)} · {rows.length} punches</p>
          <table className="tbl">
            <thead><tr><th>Time</th><th>Name</th><th>Punch</th><th>Location</th><th>Selfie</th><th>Outlet photo</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const photo = photoUrl(r.photo_path)
                const shop = photoUrl(r.shop_photo_path)
                const far = r.distance_m != null && r.distance_m > h.radius
                return (
                  <tr key={r.id}>
                    <td data-label="Time">{timeOf(r.punched_at)}</td>
                    <td data-label="Name">{h.nameOf(r.user_id)}{h.staffNo(r.user_id) ? ` · ${h.staffNo(r.user_id)}` : ''}</td>
                    <td data-label="Punch">{KIND[r.kind] ?? r.kind}</td>
                    <td data-label="Location">
                      {r.lat != null && r.lng != null ? <a href={`https://www.google.com/maps?q=${r.lat},${r.lng}`} target="_blank" rel="noreferrer">Map</a> : 'None'}
                      {r.distance_m != null ? ` · ${r.distance_m}m from shop` : ''}
                      {far ? <> <span className="pill overdue">far</span></> : null}
                    </td>
                    <td data-label="Selfie">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {photo ? <a href={photo} target="_blank" rel="noreferrer"><img src={photo} alt={`${h.nameOf(r.user_id)} selfie`} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, display: 'block' }} /></a> : 'None'}
                    </td>
                    <td data-label="Outlet photo">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {shop ? <a href={shop} target="_blank" rel="noreferrer"><img src={shop} alt={`${h.nameOf(r.user_id)} outlet photo`} style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 8, display: 'block' }} /></a> : 'None'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )) : <div className="empty"><p>No punches in this range.</p></div>}
      {h.rows.length > SHOW_MAX ? <p className="cap">Showing the latest {SHOW_MAX} of {h.rows.length} punches. Pick a shorter range, or download Excel for all of them.</p> : null}
    </>
  )
}
