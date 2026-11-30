import Link from 'next/link'
import { requireOwner } from '@/lib/auth'
import { rm } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import ClaimButtons from './ClaimButtons'

export const dynamic = 'force-dynamic'

const STATUS: Record<string, [string, string]> = {
  new: ['Waiting', 'pending'], approved: ['Approved · for salary', 'approved'], filed: ['Approved · for salary', 'approved'],
  paid: ['In salary', 'paid'], rejected: ['Rejected', 'rejected'],
}
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '')

// Claims & MC: everything the team sent from Me / (+). Claims: Approve → add to salary
// (paid with salary, never a cost in the reports).
// MC: Approve records medical leave in HR. Filter: to do / all.
export default async function Claims({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  await requireOwner()
  const all = Boolean((await searchParams).all)
  let q = supabase.from('documents')
    .select('id, category, status, amount, note, doc_date, start_date, end_date, storage_path, drive_link, created_at, paid_at, app_users!documents_created_by_fkey(name)')
    .in('category', ['claim', 'mc']).order('created_at', { ascending: false }).limit(100)
  if (!all) q = q.in('status', ['new', 'approved', 'filed'])
  const { data } = await q
  const rows = (data ?? []) as any[]
  const signed = new Map<string, string>()
  const paths = rows.map(r => r.storage_path).filter(Boolean)
  if (paths.length) {
    const { data: urls } = await supabase.storage.from('vault').createSignedUrls(paths, 600)
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl)
  }
  const owed = rows.filter(r => r.category === 'claim' && (r.status === 'approved' || r.status === 'filed')).reduce((s, r) => s + Number(r.amount || 0), 0)
  const waiting = rows.filter(r => r.status === 'new').length

  return (
    <div className="doc-page">
      <h1 className="ph">Claims &amp; MC</h1>
      <p className="cap">What the team sent from their phones. Claims are paid with salary, so they stay out of the FLR and Management reports. {waiting} waiting{owed ? ` · ${rm(owed)} approved, to add to salary` : ''} · <Link href={all ? '/claims' : '/claims?all=1'}>{all ? 'Show to-do only' : 'Show all'}</Link></p>
      {rows.length ? rows.map(r => {
        const [label, pill] = STATUS[r.status] ?? [r.status, '']
        const url = r.storage_path ? signed.get(r.storage_path) : null
        return (
          <div key={r.id} className="sb-card" style={{ padding: '12px 14px' }}>
            <div className="team-row" style={{ padding: 0 }}>
              {url ? <a href={url} target="_blank" rel="noreferrer" className="doc-thumb" aria-label="Open photo">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={url} alt="" /></a> : <span className="doc-thumb"><span>📄</span></span>}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="doc-title" style={{ display: 'block' }}>
                  {r.category === 'mc' ? `🩺 MC · ${day(r.start_date)}${r.end_date && r.end_date !== r.start_date ? ` – ${day(r.end_date)}` : ''}` : `🧾 ${rm(Number(r.amount))} · ${r.note ?? ''}`}
                </span>
                <span className="cap">{r.app_users?.name ?? '?'} · sent {day(String(r.created_at).slice(0, 10))}{r.category === 'claim' && r.doc_date ? ` · receipt ${day(r.doc_date)}` : ''}{r.paid_at ? ` · in ${new Date(r.paid_at).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' })} salary` : ''}{r.drive_link ? <> · <a href={r.drive_link} target="_blank" rel="noreferrer">Drive</a></> : null}</span>
              </span>
              <span className={`pill ${pill}`}>{label}</span>
            </div>
            <ClaimButtons id={r.id} category={r.category} status={r.status} />
          </div>
        )
      }) : <div className="empty"><p>Nothing to do. Claims and MCs from the team land here.</p></div>}
    </div>
  )
}
