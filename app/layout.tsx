import './globals.css'
import type { Metadata, Viewport } from 'next'
import Nav from './_components/Nav'
import BottomNav from './_components/BottomNav'
import CrewNav from './_components/CrewNav'
import { isComingSoon } from '@/lib/access'
import { dictFor } from '@/lib/i18n'
import ConnStatus from './_components/ConnStatus'
import UploadCenter from './_components/UploadCenter'
import EyeToggle, { EYE_INIT_SCRIPT } from './_components/EyeToggle'
import { getPendingCount } from '@/lib/records'
import { getCurrentUser } from '@/lib/auth'

export const metadata: Metadata = {
  title: 'Mama Lek',
  description: 'Mama Lek — one AI HQ for the whole business.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Mama Lek', statusBarStyle: 'default' },
}

// theme-color drives the phone status-bar tint when installed to the home screen.
export const viewport: Viewport = {
  themeColor: '#FAF7F2',
  width: 'device-width',
  initialScale: 1,
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  // Login and reset pages get no menu, so nothing leaks to someone not logged in.
  if (!user) {
    return (
      <html lang="en">
        <body>{children}</body>
      </html>
    )
  }
  const access = { role: user.role, extra_tabs: user.extra_tabs }
  const pending = user.role === 'owner' ? await getPendingCount() : 0
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: EYE_INIT_SCRIPT }} />
        <UploadCenter>
        <EyeToggle />
        <div className="app">
          {/* Desktop sidebar — hidden on phones (BottomNav takes over ≤768px). */}
          <aside className="side">
            <div className="brand"><img className="logo" src="/icons/logo.png" alt="" /> Mama Lek</div>
            <Nav pendingCount={pending} user={access} />
          </aside>
          <main className="main"><ConnStatus />{children}</main>
        </div>
        {/* Phone bottom bar — hidden on desktop. Owners get the full bar; everyone else
            the crew bar (Home · Chat · + · Tasks · Me) in their own language. */}
        {user.role === 'owner'
          ? <BottomNav user={access} />
          : <CrewNav t={dictFor(user.lang)} chatSoon={isComingSoon(access, '/chat')} />}
        </UploadCenter>
      </body>
    </html>
  )
}
