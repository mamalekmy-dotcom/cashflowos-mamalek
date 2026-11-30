import Link from 'next/link'
import { GRANTABLE_TABS, showsTab } from '@/lib/access'
import { crewContext } from '@/lib/crew'

export const dynamic = 'force-dynamic'

const ICON: Record<string, string> = {
  '/': '📊', '/report': '📝', '/flr': '🍩', '/cogs': '📈', '/mgmt': '🗂️', '/content': '📣', '/tasks': '✅', '/approvals': '🧾',
  '/employees': '🤖', '/vault': '🗄️', '/suppliers': '🚚', '/stock': '📦', '/count': '🧮', '/people': '👥', '/team': '🗓️',
  '/scan': '📷', '/docs': '📁', '/chat': '💬', '/hr': '🌴', '/marketing': '📢', '/crm': '🤝',
}

// HUB, like Escor: one grid of every section this person can open.
export default async function Hub() {
  const { user, t } = await crewContext()
  const tabs = [
    { href: '/clock', label: t['nav.home'] },
    ...GRANTABLE_TABS.filter(tab => showsTab(user, tab.href)),
    { href: '/me', label: t['nav.me'] },
  ]
  return (
    <div className="doc-page">
      <h1 className="ph">{t['mgr.hub']}</h1>
      <p className="cap">{t['mgr.hubSub']}</p>
      <div className="crew-tiles hub-grid">
        {tabs.map(tab => (
          <Link key={tab.href} href={tab.href} className="crew-tile">
            <span aria-hidden="true">{ICON[tab.href] ?? (tab.href === '/clock' ? '🏠' : '👤')}</span>{tab.label}
          </Link>
        ))}
      </div>
    </div>
  )
}
