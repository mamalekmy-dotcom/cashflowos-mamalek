'use client'
import PendingIcon from './PendingIcon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import MoreSheet from './MoreSheet'
import QuickSheet from './QuickSheet'
import { TabIcon, MoreIcon, PlusIcon } from './icons'
import { OWNER_QUICK, REPORT_PATHS, NAV_GROUPS } from './nav-data'
import { isComingSoon, showsTab, type AccessUser } from '@/lib/access'

// The owners' phone bar: Home · Reports · (+) · Approvals · More. (+) opens Quick
// actions (as in Escor Lite); More holds every other section.
const BAR = ['/', '/reports', '/approvals']

export default function BottomNav({ user }: { user: AccessUser }) {
  const path = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(false)
  useEffect(() => { setMoreOpen(false); setQuickOpen(false) }, [path])
  const on = (href: string) => (href === '/reports' ? REPORT_PATHS.includes(path) : path === href)
  const more = NAV_GROUPS.flatMap(g => g.tabs).filter(t => !BAR.includes(t.href) && showsTab(user, t.href))
    .map(t => (isComingSoon(user, t.href) ? { ...t, label: `${t.label} · coming soon` } : t))
  const tab = (href: string, label: string) => (
    <Link href={href} className={on(href) ? 'active' : ''} onClick={() => { setMoreOpen(false); setQuickOpen(false) }}>
      <PendingIcon size={21}><TabIcon href={href} size={21} /></PendingIcon>
      {label}
    </Link>
  )
  return (
    <>
      <nav className="bottomnav">
        {tab('/', 'Home')}
        {tab('/reports', 'Reports')}
        <button type="button" className="crew-plus" aria-label="Quick actions" aria-expanded={quickOpen} onClick={() => { setMoreOpen(false); setQuickOpen(v => !v) }}>
          <PlusIcon size={24} strokeWidth={2} aria-hidden="true" />
        </button>
        {tab('/approvals', 'Approvals')}
        <button type="button" className={`bn-more${more.some(t => t.href === path) ? ' active' : ''}`} aria-haspopup="dialog" aria-expanded={moreOpen}
          onClick={() => { setQuickOpen(false); setMoreOpen(v => !v) }}>
          <MoreIcon size={21} strokeWidth={1.6} aria-hidden="true" />
          More
        </button>
      </nav>
      <MoreSheet tabs={more} open={moreOpen} onClose={() => setMoreOpen(false)} />
      <QuickSheet title="Quick actions" actions={OWNER_QUICK} open={quickOpen} onClose={() => setQuickOpen(false)} />
    </>
  )
}
