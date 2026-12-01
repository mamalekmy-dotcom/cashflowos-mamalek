import Link from 'next/link'
import { requireTab } from '@/lib/auth'
import { reportFor, type PersonReport, type Punch } from '@/lib/attendance'
import { ROLES } from '@/lib/access'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import { CopyReport, OvertimeButtons, PinForm, PublishButton, ShiftManager, ShiftPicker } from './TeamControls'

export const dynamic = 'force-dynamic'

const TABS = [['week', 'Week'], ['ot', 'OT'], ['report', 'Report'], ['shift', 'Shift'], ['shop', 'Shop']]
const DEFAULT_RADIUS_M = 100
const iso = (d: Date) => d.toISOString().slice(0, 10)
const hours = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`
const roleName = (role: string) => ROLES.find(r => r.key === role)?.label ?? role
const flagsOf = (r: PersonReport) => [
  r.days === 0 && 'No punches',
  r.noShift && 'No shift',
  r.farFromPin && 'Far from pin',
  r.noGps && 'No GPS',
  r.missingOut && 'Missing clock-out',
].filter(Boolean) as string[]

type Person = { id: number; name: string; role: string }

async function Week({ people, start }: { people: Person[]; start: string }) {
  const first = new Date(`${start}T00:00:00Z`)
  const days = Array.from({ length: 7 }, (_, i) => iso(new Date(first.getTime() + i * 86_400_000)))
  const [{ data: shifts }, { data: roster }, { data: pub }] = await Promise.all([
    supabase.from('shift_types').select('code').eq('archived', false).order('code'),
    supabase.from('roster').select('user_id, work_date, shift_code').gte('work_date', days[0]).lte('work_date', days[6]),
    supabase.from('roster_weeks').select('published_at, app_users(name)').eq('week_start', start).maybeSingle(),
  ])
  const codes = (shifts ?? []).map(s => s.code as string)
  const when = pub?.published_at ? new Date(pub.published_at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''
  const by = (pub?.app_users as unknown as { name: string } | null)?.name
  const shiftFor = (id: number, day: string) => roster?.find(r => r.user_id === id && r.work_date === day)?.shift_code ?? ''
  const jump = (by: number) => iso(new Date(first.getTime() + by * 7 * 86_400_000))

  return (
    <>
      <div className="pulse-head">
        <Link className="btn ghost" href={`/team?week=${jump(-1)}`} aria-label="Previous week">‹</Link>
        <strong>{days[0]} to {days[6]}</strong>
        <Link className="btn ghost" href={`/team?week=${jump(1)}`} aria-label="Next week">›</Link>
      </div>
      <div className={`publish-bar${pub ? ' on' : ''}`}>
        <span>{pub ? <><b>Published</b> {when}{by ? ` by ${by}` : ''}. The team sees this week. Changes show to them straight away.</> : <><b>Draft.</b> The team can&apos;t see this week yet.</>}</span>
        <PublishButton week={start} published={Boolean(pub)} />
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tbl">
          <thead><tr><th>Person</th>{days.map(d => <th key={d}>{d.slice(5)}<span className="wk-day">{new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })}</span></th>)}</tr></thead>
          <tbody>
            {people.map(person => (
              <tr key={person.id}>
                <td>{person.name}</td>
                {days.map(day => (
                  <td key={`${day}-${shiftFor(person.id, day)}`}>
                    <ShiftPicker userId={person.id} day={day} value={shiftFor(person.id, day)} codes={codes} name={person.name} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

async function Overtime() {
  const { data } = await supabase
    .from('ot_requests')
    .select('id, work_date, hours, app_users!ot_requests_user_id_fkey(name)')
    .eq('status', 'pending')
    .order('work_date', { ascending: false })
  if (!data?.length) return <p className="cap">Nothing waiting. Overtime appears here when someone clocks out after their shift ends.</p>
  return (
    <>
      <p className="cap">Hours only, not pay.</p>
      {data.map(ot => (
        <div className="admin-card" key={ot.id}>
          <p className="rowlabel" style={{ marginBottom: 2 }}>{(ot.app_users as unknown as { name: string }).name} · {ot.hours}h</p>
          <p className="cap" style={{ margin: '0 0 10px' }}>{ot.work_date}</p>
          <OvertimeButtons id={ot.id} />
        </div>
      ))}
    </>
  )
}

async function Report({ people, month }: { people: Person[]; month: string }) {
  const from = `${month}-01`
  const next = new Date(`${from}T00:00:00Z`)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const to = iso(next)
  const [{ data: punches }, { data: roster }, { data: pinRow }] = await Promise.all([
    supabase.from('punches').select('user_id, kind, punched_at, distance_m, lat').gte('punched_at', `${from}T00:00:00+08:00`).lt('punched_at', `${to}T00:00:00+08:00`),
    supabase.from('roster').select('user_id, work_date').gte('work_date', from).lt('work_date', to),
    supabase.from('app_settings').select('value').eq('key', 'shop_pin').maybeSingle(),
  ])
  const radius = (pinRow?.value as { radius?: number } | undefined)?.radius ?? DEFAULT_RADIUS_M
  const rows = people.map(person => {
    const report = reportFor(
      ((punches ?? []) as Punch[]).filter(p => p.user_id === person.id),
      new Set((roster ?? []).filter(r => r.user_id === person.id).map(r => r.work_date as string)),
      radius,
    )
    return { person, report, flags: flagsOf(report) }
  })
  const sheet = [
    ['Name', 'Role', 'Days present', 'Hours', 'Checks'].join('\t'),
    ...rows.map(r => [r.person.name, roleName(r.person.role), r.report.days, (r.report.minutes / 60).toFixed(2), r.flags.join(', ')].join('\t')),
  ].join('\n')

  return (
    <>
      <p className="cap">{month} · {rows.length} people · {rows.filter(r => r.flags.length).length} to check</p>
      <CopyReport text={sheet} />
      <table className="tbl" style={{ marginTop: 14 }}>
        <thead><tr><th>Person</th><th>Days</th><th>Hours</th><th>Checks</th></tr></thead>
        <tbody>
          {rows.map(({ person, report, flags }) => (
            <tr key={person.id}>
              <td data-label="Person">{person.name}</td>
              <td data-label="Days">{report.days}</td>
              <td data-label="Hours">{hours(report.minutes)}</td>
              <td data-label="Checks">{flags.join(' · ') || 'OK'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

async function Shifts({ owner }: { owner: boolean }) {
  const { data } = await supabase.from('shift_types').select('code, start_time, end_time, break_minutes, start2, end2').eq('archived', false).order('code')
  const t = (v: unknown) => (v ? String(v).slice(0, 5) : '')
  const rows = (data ?? []).map(s => ({ code: s.code as string, start: t(s.start_time), end: t(s.end_time), breakMinutes: Number(s.break_minutes) || 0, start2: t(s.start2), end2: t(s.end2) }))
  return <ShiftManager shifts={rows} owner={owner} />
}

async function Shop({ owner }: { owner: boolean }) {
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'shop_pin').maybeSingle()
  const pin = (data?.value as { lat: number; lng: number; radius: number } | undefined) ?? null
  if (!owner) return <p className="cap">{pin ? `Clock-in is allowed within ${pin.radius} m of the shop (${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}). Only owners change it.` : 'No shop pin set yet. Owners set it.'}</p>
  return <PinForm saved={pin} />
}

export default async function TalentHQ({ searchParams }: { searchParams: Promise<{ tab?: string; week?: string; month?: string }> }) {
  const me = await requireTab('/team')
  const owner = me.role === 'owner'
  const { tab = 'week', week, month } = await searchParams
  const today = todayISO()
  const monday = new Date(`${today}T00:00:00Z`)
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7))
  const { data } = await supabase.from('app_users').select('id, name, role').eq('active', true).order('name')
  const people = (data ?? []) as Person[]
  const { count } = await supabase.from('ot_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending')

  return (
    <>
      <h1 className="ph">Talent HQ</h1>
      <p className="cap">Team, roster and overtime.</p>
      <div className="btnrow" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
        {TABS.map(([key, label]) => (
          <Link key={key} href={`/team?tab=${key}`} className={`btn${tab === key ? '' : ' ghost'}`}>
            {label}{key === 'ot' && count ? ` · ${count}` : ''}
          </Link>
        ))}
      </div>
      {tab === 'ot' ? <Overtime /> : null}
      {tab === 'report' ? <Report people={people} month={/^\d{4}-\d{2}$/.test(month ?? '') ? (month as string) : today.slice(0, 7)} /> : null}
      {tab === 'shift' ? <Shifts owner={owner} /> : null}
      {tab === 'shop' ? <Shop owner={owner} /> : null}
      {tab === 'week' ? <Week people={people} start={/^\d{4}-\d{2}-\d{2}$/.test(week ?? '') ? (week as string) : iso(monday)} /> : null}
    </>
  )
}
