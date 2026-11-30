'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import type { Dict } from '@/lib/i18n'

// The phone bar for everyone except owners, like Escor: Home · Chat · (+) · Tasks · Me.
// (+) opens Quick actions: scan a document, apply leave, new claim, report a problem.
export default function CrewNav({ t, chatSoon }: { t: Dict; chatSoon: boolean }) {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  const on = (href: string) => (href === '/me' ? path.startsWith('/me') : path === href)
  const tab = (href: string, ico: string, label: string, soon = false) => (
    <Link href={href} className={on(href) ? 'active' : ''} onClick={() => setOpen(false)}>
      <span className="ico" aria-hidden="true">{ico}</span>
      {label}
      {soon ? <span className="bn-soon">{t['nav.soon']}</span> : null}
    </Link>
  )
  const actions = [
    { href: '/scan', ico: '📷', title: t['quick.scan'], sub: t['quick.scanSub'] },
    { href: '/me/leave', ico: '🌴', title: t['quick.leave'], sub: t['quick.leaveSub'] },
    { href: '/me/claim', ico: '🧾', title: t['quick.claim'], sub: t['quick.claimSub'] },
    { href: '/me/problem', ico: '⚠️', title: t['quick.problem'], sub: t['quick.problemSub'] },
  ]
  return (
    <>
      <nav className="bottomnav crewnav">
        {tab('/clock', '🏠', t['nav.home'])}
        {tab('/chat', '💬', t['nav.chat'], chatSoon)}
        <button type="button" className="crew-plus" aria-label={t['quick.title']} aria-expanded={open} onClick={() => setOpen(v => !v)}>+</button>
        {tab('/tasks', '✅', t['nav.tasks'])}
        {tab('/me', '👤', t['nav.me'])}
      </nav>
      {open ? (
        <div className="punch-sheet" role="dialog" aria-label={t['quick.title']} onClick={e => { if (e.target === e.currentTarget) setOpen(false) }}>
          <div className="punch-sheet-body crew-quick">
            <p className="card-title">{t['quick.title']}</p>
            {actions.map(a => (
              <Link key={a.href} href={a.href} className="crew-quick-row" onClick={() => setOpen(false)}>
                <span className="sb-ico" aria-hidden="true">{a.ico}</span>
                <span><strong>{a.title}</strong><br /><span className="cap">{a.sub}</span></span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </>
  )
}
