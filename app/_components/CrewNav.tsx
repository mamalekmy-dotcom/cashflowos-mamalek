'use client'
import PendingIcon from './PendingIcon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { Dict } from '@/lib/i18n'
import { CalendarCheck, Home, MessageCircle, Plus, ReceiptText, ScanLine, SquareCheck, TriangleAlert, User, type LucideIcon } from 'lucide-react'
import QuickSheet from './QuickSheet'

// The phone bar for everyone except owners, like Escor: Home · Chat · (+) · Tasks · Me.
// (+) opens Quick actions: scan a document, apply leave, new claim, report a problem.
export default function CrewNav({ t, chatSoon }: { t: Dict; chatSoon: boolean }) {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [path])
  const on = (href: string) => (href === '/me' ? path.startsWith('/me') : path === href)
  const tab = (href: string, Icon: LucideIcon, label: string, soon = false) => (
    <Link href={href} className={on(href) ? 'active' : ''} onClick={() => setOpen(false)}>
      <PendingIcon size={21}><Icon size={21} strokeWidth={1.6} aria-hidden="true" /></PendingIcon>
      {label}
      {soon ? <span className="bn-soon">{t['nav.soon']}</span> : null}
    </Link>
  )
  const actions = [
    { href: '/scan', icon: ScanLine, title: t['quick.scan'], sub: t['quick.scanSub'] },
    { href: '/me/leave', icon: CalendarCheck, title: t['quick.leave'], sub: t['quick.leaveSub'] },
    { href: '/me/claim', icon: ReceiptText, title: t['quick.claim'], sub: t['quick.claimSub'] },
    { href: '/me/problem', icon: TriangleAlert, title: t['quick.problem'], sub: t['quick.problemSub'] },
  ]
  return (
    <>
      <nav className="bottomnav crewnav">
        {tab('/clock', Home, t['nav.home'])}
        {tab('/chat', MessageCircle, t['nav.chat'], chatSoon)}
        <button type="button" className="crew-plus" aria-label={t['quick.title']} aria-expanded={open} onClick={() => setOpen(v => !v)}>
          <Plus size={24} strokeWidth={2} aria-hidden="true" />
        </button>
        {tab('/tasks', SquareCheck, t['nav.tasks'])}
        {tab('/me', User, t['nav.me'])}
      </nav>
      <QuickSheet title={t['quick.title']} actions={actions} open={open} onClose={() => setOpen(false)} />
    </>
  )
}
