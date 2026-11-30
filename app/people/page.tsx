import Link from 'next/link'
import { redirect } from 'next/navigation'
import { levelName } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'
import { openInvites } from '@/lib/invites'
import { supabase } from '@/lib/supabase'
import { AddPerson } from './PeopleForms'

export const dynamic = 'force-dynamic'

export type TeamRow = { href: string; name: string; level: string; title: string; status: 'registered' | 'disabled' | 'invited' | 'none'; left: boolean }

const STATUS = { registered: ['Registered', 'done'], disabled: ['Login disabled', 'overdue'], invited: ['Not registered · link sent', 'pending'], none: ['Not registered', 'pending'] } as const

// Everyone in one list, like Escor's team. Each person opens to Personal info, Login &
// access, and Leave. A person is their Team profile (hr_people); owners and old logins
// without a profile show too, so nobody is missing.
export default async function Team({ searchParams }: { searchParams: Promise<{ left?: string }> }) {
  const me = await getCurrentUser()
  if (!me) redirect('/login')
  const showLeft = Boolean((await searchParams).left)
  const [{ data: people }, { data: users }, invites] = await Promise.all([
    supabase.from('hr_people').select('id, full_name, preferred_name, position, employment_status, user_id, is_demo').order('full_name'),
    supabase.from('app_users').select('id, name, role, active').order('name'),
    openInvites(),
  ])
  const byUser = new Map(((users ?? []) as any[]).map(u => [Number(u.id), u]))
  const rows: TeamRow[] = []
  for (const p of (people ?? []) as any[]) {
    const u = p.user_id ? byUser.get(Number(p.user_id)) : null
    const inv = invites.get(Number(p.id))
    rows.push({
      href: `/people/${p.id}`, name: `${p.preferred_name || p.full_name}${p.is_demo ? ' (demo)' : ''}`,
      level: u ? levelName(u.role) : inv ? levelName(inv.level) : '—', title: p.position ?? '',
      status: u ? (u.active ? 'registered' : 'disabled') : inv ? 'invited' : 'none', left: p.employment_status === 'left',
    })
  }
  const linked = new Set(((people ?? []) as any[]).map(p => Number(p.user_id)).filter(Boolean))
  for (const u of (users ?? []) as any[]) {
    if (linked.has(Number(u.id))) continue
    rows.push({ href: `/people/u${u.id}`, name: u.name, level: levelName(u.role), title: u.role === 'owner' ? 'Owner' : '', status: u.active ? 'registered' : 'disabled', left: !u.active })
  }
  const order = { Owner: 0, Manager: 1, Supervisor: 2, Crew: 3, '—': 4 } as Record<string, number>
  const shown = rows.filter(r => showLeft || !r.left).sort((a, b) => (order[a.level] ?? 5) - (order[b.level] ?? 5) || a.name.localeCompare(b.name))
  const waiting = shown.filter(r => r.status === 'invited' || r.status === 'none').length

  return (
    <div className="doc-page">
      <div className="card-head">
        <div>
          <h1 className="ph">Team</h1>
          <p className="cap" style={{ margin: 0 }}>{shown.length} people{waiting ? ` · ${waiting} not registered` : ''} · <Link href={showLeft ? '/people' : '/people?left=1'}>{showLeft ? 'Hide leavers' : 'Show leavers'}</Link></p>
        </div>
      </div>
      {me.role === 'owner' ? <div style={{ margin: '12px 0' }}><AddPerson /></div> : null}
      {shown.map(r => {
        const [label, pill] = STATUS[r.status]
        return (
          <Link key={r.href} href={r.href} className="sb-card team-row">
            <span className="sb-ico" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="doc-title" style={{ display: 'block' }}>{r.name}</span>
              <span className="cap">{r.level}{r.title && r.title !== r.level ? ` · ${r.title}` : ''}{r.left ? ' · left' : ''}</span>
            </span>
            <span className={`pill ${pill}`}>{label}</span>
          </Link>
        )
      })}
    </div>
  )
}
