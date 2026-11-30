import Link from 'next/link'
import { requireOwner } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const ITEMS = [
  { href: '/people', title: 'Team', text: 'Add people (personal invite link), their personal info, login & access, reset passwords.' },
  { href: '/hr/settings', title: 'Leave rules', text: 'Leave types, public holidays, how days are counted, who may approve.' },
  { href: '/team', title: 'Roster, shifts & shop pin', text: 'Shift times and breaks, and where clock-in is allowed.' },
  { href: '/subscriptions', title: 'Subscriptions', text: 'Paid tools and when they renew.' },
]

// Settings (was Admin): outlet-wide things only. Anything about one person is on Team.
export default async function Settings() {
  await requireOwner()
  return (
    <div className="doc-page">
      <h1 className="ph">Settings</h1>
      <p className="cap">Outlet-wide settings. Anything about one person (personal info, login, level, reset password) is on <Link href="/people">Team</Link>.</p>
      {ITEMS.map(i => (
        <Link key={i.href} href={i.href} className="sb-card team-row">
          <span style={{ flex: 1 }}>
            <span className="doc-title" style={{ display: 'block' }}>{i.title}</span>
            <span className="cap">{i.text}</span>
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      ))}
    </div>
  )
}
