import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { accessLevel, levelName } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import { leaveFor } from '@/lib/hr/data'
import { getHRContext, mayDecideLeave } from '@/lib/hr/guard'
import { isHR } from '@/lib/hr/rules'
import { inviteUrl, openInvites } from '@/lib/invites'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import LeaveSummary from '../../hr/LeaveSummary'
import { LeaveForm, LedgerForm, PersonEditor, PrivateEditor } from '../../hr/HRControls'
import DeletePerson from '../DeletePerson'
import { InviteCard, LoginAccess, type LoginUser } from '../PeopleForms'

export const dynamic = 'force-dynamic'

const BASIC = 'id, staff_no, full_name, preferred_name, department, position, career_level, manager_id, join_date, employment_status, probation_end, next_review_date, is_demo, user_id, phone, emergency_contacts'
const LOGIN = 'id, name, email, role, extra_tabs, telegram_id, active, can_send_bills'
const STATUS: Record<string, string> = { probation: 'Probation', confirmed: 'Confirmed', notice: 'Notice', left: 'Left' }

// One person, three separate tabs:
//   Personal info  (their HR profile: name, phone, position, dates, private fields)
//   Login & access (login ID, reset password, level, extra tabs, disable) — owners only
//   Leave          (balance, history, record leave)
// /people/12 is profile 12; /people/u9 is a login with no profile yet (e.g. an owner).
export default async function Person({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const me = await getCurrentUser()
  if (!me) redirect('/login')
  if (!accessLevel(me, '/people')) redirect('/clock')
  const owner = me.role === 'owner'
  const raw = (await params).id
  const askedTab = (await searchParams).tab
  const loginOnly = /^u\d+$/.test(raw)
  const id = Number(loginOnly ? raw.slice(1) : raw)
  if (!Number.isInteger(id)) notFound()

  const person = loginOnly ? null : (await supabase.from('hr_people').select(BASIC).eq('id', id).maybeSingle()).data as any
  if (!loginOnly && !person) notFound()
  const userId = loginOnly ? id : person?.user_id ? Number(person.user_id) : null
  const user = userId ? (await supabase.from('app_users').select(LOGIN).eq('id', userId).maybeSingle()).data as LoginUser | null : null
  if (loginOnly && !user) notFound()

  const tabs = [
    ...(person ? [['info', 'Personal info']] : []),
    ...(owner ? [['login', 'Login & access']] : []),
    ...(person ? [['leave', 'Leave']] : []),
  ] as [string, string][]
  const tab = tabs.some(t => t[0] === askedTab) ? askedTab! : tabs[0][0]
  const invites = person && !user ? await openInvites() : null
  const invite = invites?.get(id) ?? null
  const name = person ? (person.preferred_name || person.full_name) : user!.name
  const level = user ? levelName(user.role) : invite ? levelName(invite.level) : null
  const status = user ? (user.active ? 'Registered' : 'Login disabled') : invite ? 'Not registered · link sent' : 'Not registered'
  const str = (v: unknown) => (v == null ? '' : String(v))

  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/people">← Team</Link></p>
      <h1 className="ph">{name}</h1>
      <p className="cap" style={{ marginTop: 2 }}>{[level, person?.position, status, person?.staff_no ? `HR no. ${person.staff_no}` : null].filter(Boolean).join(' · ')}</p>
      <div className="sb-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }}>
        {tabs.map(([k, label]) => <Link key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} href={`/people/${raw}?tab=${k}`}>{label}</Link>)}
      </div>
      {tab === 'info' && person ? <InfoTab id={id} person={person} owner={owner} hasLogin={Boolean(user)} /> : null}
      {tab === 'login' && owner ? (
        user ? <LoginAccess user={user} /> : <InviteCard personId={id} name={str(person?.preferred_name || person?.full_name)} phone={str(person?.phone)} level={invite?.level ?? 'crew'} link={invite ? inviteUrl(invite.token) : null} />
      ) : null}
      {tab === 'leave' && person ? <LeaveTab id={id} /> : null}
    </div>
  )
}

async function InfoTab({ id, person, owner, hasLogin }: { id: number; person: any; owner: boolean; hasLogin: boolean }) {
  const str = (v: unknown) => (v == null ? '' : String(v))
  const ctx = await getHRContext()
  const hr = ctx ? isHR(ctx.viewer) : false
  if (!hr) {
    // Managers: read only, no private fields.
    const rows: [string, string][] = [
      ['Full name', str(person.full_name)], ['Position', str(person.position)], ['Department', str(person.department)],
      ['Phone', str(person.phone)], ['Joined', str(person.join_date)], ['Status', STATUS[person.employment_status] ?? str(person.employment_status)],
    ]
    return <div className="admin-card">{rows.map(([k, v]) => <p key={k} className="cap" style={{ margin: '4px 0' }}><strong>{k}:</strong> {v || '—'}</p>)}</div>
  }
  const [priv, everyone, users] = await Promise.all([
    supabase.from('hr_people_private').select('id_number, bank_details, salary, medical_notes').eq('person_id', id).maybeSingle(),
    supabase.from('hr_people').select('id, full_name').neq('id', id).order('full_name'),
    supabase.from('app_users').select('id, name, email').eq('active', true).order('name'),
  ])
  return (
    <>
      <PersonEditor
        initial={{
          id, staff_no: str(person.staff_no), full_name: str(person.full_name), preferred_name: str(person.preferred_name), department: str(person.department),
          position: str(person.position), career_level: str(person.career_level), manager_id: str(person.manager_id),
          user_id: str(person.user_id), join_date: str(person.join_date), employment_status: str(person.employment_status),
          probation_end: str(person.probation_end), next_review_date: str(person.next_review_date), phone: str(person.phone),
          emergency_contacts: ((person.emergency_contacts as { note?: string }[] | null) ?? []).map(c => c.note).filter(Boolean).join('; '),
        }}
        managers={(everyone.data ?? []).map(m => ({ value: String(m.id), label: m.full_name }))}
        logins={(users.data ?? []).map(u => ({ value: String(u.id), label: `${u.name} (${u.email})` }))}
      />
      <PrivateEditor personId={id} initial={{
        id_number: str(priv.data?.id_number), bank_details: str(priv.data?.bank_details),
        salary: str(priv.data?.salary), medical_notes: str(priv.data?.medical_notes),
      }} />
      {owner ? <DeletePerson id={id} name={str(person.preferred_name) || str(person.full_name)} hasLogin={hasLogin} /> : null}
    </>
  )
}

async function LeaveTab({ id }: { id: number }) {
  const ctx = await getHRContext()
  const hr = ctx ? isHR(ctx.viewer) : false
  const today = todayISO()
  const year = Number(today.slice(0, 4))
  const leave = await leaveFor(id, year)
  const types = leave.types.filter(t => t.active).map(t => ({ value: t.code, label: t.name }))
  return (
    <>
      <p className="rowlabel">Leave {year}</p>
      <LeaveSummary {...leave} canCancel={r => r.status === 'approved' && Boolean(ctx && mayDecideLeave(ctx, id))} />
      {hr ? <LeaveForm types={types} personId={id} today={today} /> : null}
      {hr ? <LedgerForm personId={id} types={types} year={year} /> : null}
    </>
  )
}
