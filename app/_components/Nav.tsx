'use client'
import PendingIcon from './PendingIcon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { isComingSoon, showsTab, type AccessUser } from '@/lib/access'
import { TabIcon, PlusIcon } from './icons'
import QuickSheet from './QuickSheet'
import { NAV_GROUPS, OWNER_QUICK, REPORT_PATHS } from './nav-data'

export { NAV_GROUPS }
export const TABS = NAV_GROUPS.flatMap(g => g.tabs)

// The laptop side menu (dark): line icons, grouped, a count on Approvals, and the
// Quick actions button at the bottom for owners. Only tabs this person can reach are
// listed; proxy.ts does the blocking.
export default function Nav({ pendingCount, user }: { pendingCount?: number; user: AccessUser }) {
  const path = usePathname()
  const [quick, setQuick] = useState(false)
  useEffect(() => { setQuick(false) }, [path])
  const groups = NAV_GROUPS
    .map(group => ({ ...group, tabs: group.tabs.filter(t => showsTab(user, t.href)) }))
    .filter(group => group.tabs.length > 0)
  const active = (href: string) => (href === '/reports' ? REPORT_PATHS.includes(path) : path === href)
  return (
    <>
      <nav className="nav">
        {groups.map(group => (
          <div className="nav-group" key={group.label}>
            <p className="nav-label">{group.label}</p>
            {group.tabs.map(t => (
              <Link key={t.href} href={t.href} className={active(t.href) ? 'active' : ''}>
                <span className="nav-item"><PendingIcon size={18}><TabIcon href={t.href} size={18} /></PendingIcon><span>{t.label}</span></span>
                {isComingSoon(user, t.href) ? <span className="bn-soon">Soon</span> : null}
                {t.href === '/approvals' && pendingCount ? (
                  <span className="nav-badge" aria-label={`${pendingCount} pending`}>{pendingCount}</span>
                ) : null}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      {user.role === 'owner' ? (
        <>
          <button type="button" className="nav-quick" onClick={() => setQuick(true)}>
            <PlusIcon size={18} strokeWidth={2} aria-hidden="true" /> Quick actions
          </button>
          <QuickSheet title="Quick actions" actions={OWNER_QUICK} open={quick} onClose={() => setQuick(false)} />
        </>
      ) : null}
    </>
  )
}
