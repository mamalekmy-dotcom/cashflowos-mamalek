'use client'
import PendingIcon from './PendingIcon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { LucideIcon } from 'lucide-react'

// The (+) sheet, copied from Escor Lite: "Quick actions", rows with an icon tile,
// a bold title and a one-line hint. Closes on a backdrop tap or a row tap.
export type QuickAction = { href: string; icon: LucideIcon; title: string; sub: string }

export default function QuickSheet({ title, actions, open, onClose }: { title: string; actions: QuickAction[]; open: boolean; onClose: () => void }) {
  const path = usePathname()
  if (!open) return null
  return (
    <div className="qs-backdrop" role="presentation" onClick={onClose}>
      <div className="qs-panel" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="qs-handle" aria-hidden="true" />
        <p className="qs-title">{title}</p>
        <div className="qs-list">
          {actions.map(a => (
            <Link key={a.href} href={a.href} className="qs-row" onClick={() => { if (a.href === path) onClose() }}>
              <span className="qs-ico"><PendingIcon size={20}><a.icon size={20} strokeWidth={1.6} aria-hidden="true" /></PendingIcon></span>
              <span><strong>{a.title}</strong><span className="qs-sub">{a.sub}</span></span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  )
}
