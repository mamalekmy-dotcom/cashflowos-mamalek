'use client'
import PendingIcon from './PendingIcon'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { TabIcon } from './icons'

// The slide-up "More" sheet for phones: every section that isn't on the bottom bar.
// Closes on a backdrop tap, on a link tap, or via the Close button.
export type MoreTab = { href: string; label: string }

export default function MoreSheet({ tabs, open, onClose }: { tabs: MoreTab[]; open: boolean; onClose: () => void }) {
  const path = usePathname()
  if (!open) return null
  return (
    <div className="ms-backdrop" onClick={onClose} role="presentation">
      <div className="ms-panel" role="dialog" aria-modal="true" aria-label="More sections" onClick={e => e.stopPropagation()}>
        <div className="ms-handle" aria-hidden="true" />
        <p className="ms-title">All sections</p>
        <div className="ms-grid">
          {tabs.map(t => (
            <Link key={t.href} href={t.href} className={path === t.href ? 'active' : ''} onClick={() => { if (t.href === path) onClose() }}>
              <span className="ms-ico"><PendingIcon size={22}><TabIcon href={t.href} size={22} /></PendingIcon></span>
              <span>{t.label}</span>
            </Link>
          ))}
        </div>
        <button type="button" className="ms-close" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
