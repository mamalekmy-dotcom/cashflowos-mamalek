import Link from 'next/link'
import { crewContext } from '@/lib/crew'
import { todayISO } from '@/lib/records'
import { ClaimForm } from '../MeForms'

export const dynamic = 'force-dynamic'

export default async function NewClaim() {
  const { t } = await crewContext()
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/clock">{t['common.back']}</Link></p>
      <h1 className="ph">{t['claim.title']}</h1>
      <p className="cap">{t['claim.sub']}</p>
      <ClaimForm t={t} today={todayISO()} />
    </div>
  )
}
