import PendingIcon from '../_components/PendingIcon'
import Link from 'next/link'
import { GRANTABLE_TABS, showsTab } from '@/lib/access'
import { crewContext } from '@/lib/crew'
import { TabIcon } from '../_components/icons'

export const dynamic = 'force-dynamic'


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
            <span className="hm-ico"><PendingIcon><TabIcon href={tab.href === '/clock' ? '/' : tab.href} size={20} /></PendingIcon></span>{tab.label}
          </Link>
        ))}
      </div>
    </div>
  )
}
