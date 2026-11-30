import Link from 'next/link'
import { crewContext } from '@/lib/crew'
import { ProblemForm } from '../MeForms'

export const dynamic = 'force-dynamic'

export default async function Problem() {
  const { t } = await crewContext()
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/clock">{t['common.back']}</Link></p>
      <h1 className="ph">{t['problem.title']}</h1>
      <p className="cap">{t['problem.sub']}</p>
      <ProblemForm t={t} />
    </div>
  )
}
