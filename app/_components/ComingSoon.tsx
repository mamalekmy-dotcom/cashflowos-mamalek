import { Construction } from 'lucide-react'
import { redirect } from 'next/navigation'
import { isComingSoon } from '@/lib/access'
import { getCurrentUser } from '@/lib/auth'

// Wraps a section that isn't launched to the team yet (COMING_SOON in lib/access.ts).
// Owners see the real pages; everyone else sees this card.
export default async function ComingSoon({ href, title, text, children }: { href: string; title: string; text: string; children: React.ReactNode }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!isComingSoon(user, href)) return <>{children}</>
  return (
    <div className="doc-page">
      <div className="card" style={{ textAlign: 'center', padding: '40px 24px' }}>
        <p style={{ margin: 0, color: 'var(--clay-deep)' }} aria-hidden="true"><Construction size={40} strokeWidth={1.4} /></p>
        <h1 className="ph" style={{ marginTop: 8 }}>{title}: coming soon</h1>
        <p className="cap">{text}</p>
      </div>
    </div>
  )
}
