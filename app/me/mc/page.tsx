import Link from 'next/link'
import { redirect } from 'next/navigation'
import { crewContext } from '@/lib/crew'
import { todayISO } from '@/lib/records'
import { MCForm } from '../MeForms'

export const dynamic = 'force-dynamic'

export default async function LeaveMC() {
  const { user, t } = await crewContext()
  // Leave and MC are switched off for the team for now.
  if (user.role !== 'owner') redirect('/clock')
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/clock">{t['common.back']}</Link></p>
      <h1 className="ph">{t['mc.title']}</h1>
      <p className="cap">{t['mc.sub']}</p>
      <MCForm t={t} today={todayISO()} />
      <p className="cap">🌴 {t['mc.leaveSoon']}</p>
    </div>
  )
}
