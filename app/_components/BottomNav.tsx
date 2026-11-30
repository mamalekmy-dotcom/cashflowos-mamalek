'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import MoreSheet, { type MoreTab } from './MoreSheet'
import { isComingSoon, showsTab, type AccessUser } from '@/lib/access'

// 👉 The phone bottom bar (shown ≤768px). Four thumb-size primary tabs + a
//    "More" button that opens the slide-up sheet with everything else, so all
//    10 sections stay reachable on a phone. Keep this in sync with Nav.tsx.
const TABS: MoreTab[] = [
  { href: '/', label: 'Dashboard', ico: '🏠' },
  { href: '/report', label: 'Daily Report', ico: '📝' },
  { href: '/flr', label: 'FLR Report', ico: '🍩' },
  { href: '/cogs', label: 'COGS Report', ico: '📊' },
  { href: '/mgmt', label: 'Management Report', ico: '📑' },
  { href: '/subscriptions', label: 'Subscriptions', ico: '🔁' },
  { href: '/approvals', label: 'Approvals', ico: '🙋' },
  { href: '/csuite', label: 'AI C Suite', ico: '🏛️' },
  { href: '/content', label: 'Content', ico: '📣' },
  { href: '/tasks', label: 'Tasks', ico: '✅' },
  { href: '/employees', label: 'AI Employees', ico: '🤖' },
  { href: '/vault', label: 'Vault', ico: '🗄️' },
  { href: '/people', label: 'Team', ico: '👥' },
  { href: '/team', label: 'Roster', ico: '🗓️' },
  { href: '/clock', label: 'Clock in', ico: '⏰' },
  { href: '/team/history', label: 'Clock history', ico: '🕓' },
  { href: '/hr', label: 'HR (leave)', ico: '🌴' },
  { href: '/hr/leave', label: 'Leave approvals', ico: '✔️' },
  { href: '/claims', label: 'Claims & MC', ico: '🧾' },
  { href: '/chat', label: 'Chat', ico: '💬' },
  { href: '/suppliers', label: 'Suppliers', ico: '🚚' },
  { href: '/stock', label: 'Stock', ico: '📦' },
  { href: '/count', label: 'Stock count', ico: '🧮' },
  { href: '/scan', label: 'Scan', ico: '📷' },
  { href: '/docs', label: 'Doc Center', ico: '📁' },
  { href: '/admin', label: 'Settings', ico: '⚙️' },
  { href: '/account', label: 'My account', ico: '👤' },
]

// The first 4 tabs this person can reach sit on the bar, and the rest go in More.
const BAR_SIZE = 4

export default function BottomNav({ user }: { user: AccessUser }) {
  const path = usePathname()
  const [moreOpen, setMoreOpen] = useState(false)
  const visible = TABS.filter(t => showsTab(user, t.href))
  const primary = visible.slice(0, BAR_SIZE)
  const more = visible.slice(BAR_SIZE)
  const moreActive = more.some(t => t.href === path)
  return (
    <>
      <nav className="bottomnav">
        {primary.map(t => (
          <Link
            key={t.href}
            href={t.href}
            className={path === t.href ? 'active' : ''}
            onClick={() => setMoreOpen(false)}
          >
            <span className="ico" aria-hidden="true">{t.ico}</span>
            {t.label}
            {isComingSoon(user, t.href) ? <span className="bn-soon">Soon</span> : null}
          </Link>
        ))}
        {more.length > 0 ? (
          <button
            type="button"
            className={`bn-more${moreActive ? ' active' : ''}`}
            onClick={() => setMoreOpen(v => !v)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
          >
            <span className="ico" aria-hidden="true">⋯</span>
            More
          </button>
        ) : null}
      </nav>
      <MoreSheet tabs={more.map(t => (isComingSoon(user, t.href) ? { ...t, label: `${t.label} · coming soon` } : t))} open={moreOpen} onClose={() => setMoreOpen(false)} />
    </>
  )
}
