'use client'
import { useLinkStatus } from 'next/link'

// Inside a <Link>: shows a small spinner in place of the icon while the tapped page
// loads, so you can see the tap was taken. Outside a link it just shows the icon.
export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="spin" style={{ width: size, height: size }} role="status" aria-label="Loading" />
}

export default function PendingIcon({ children, size = 18 }: { children: React.ReactNode; size?: number }) {
  const { pending } = useLinkStatus()
  return pending ? <Spinner size={size} /> : <>{children}</>
}
