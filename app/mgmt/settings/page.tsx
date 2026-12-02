import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { activeLines, GROUPS } from '@/lib/pnl'
import LineEditor from './LineEditor'

export const dynamic = 'force-dynamic'

// Owners shape the Management Report: add a line, rename it, move it to another group,
// change the order, mark it as a fixed cost (copies last month), or remove it.
export default async function MgmtSettings() {
  const user = await getCurrentUser()
  if (user?.role !== 'owner') redirect('/mgmt')
  const lines = (await activeLines()).filter(l => l.active)
  return (
    <div className="pnl-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/mgmt">Back to the report</Link></p>
      <h1 className="ph">Report lines</h1>
      <p className="cap">Every line on the Management Report. Bills filed to a line, and what you key in each month, add up under it. &quot;Fixed&quot; lines copy last month when a month is left blank.</p>
      <LineEditor groups={GROUPS.map(([key, label]) => ({ key, label }))} lines={lines.map(l => ({ id: l.id, name: l.name, grp: l.grp || 'operating', carry: l.carry, link: l.link }))} />
    </div>
  )
}
