import Link from 'next/link'
import { crewContext, dayLabel } from '@/lib/crew'
import type { Key } from '@/lib/i18n'
import { rm } from '@/lib/records'
import { supabase } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

const PILL: Record<string, string> = { new: 'pending', approved: 'approved', paid: 'paid', rejected: 'rejected' }

// What I sent (claims and MCs) and where each one is.
export default async function MyRequests() {
  const { user, t } = await crewContext()
  const { data } = await supabase.from('documents').select('id, category, status, amount, note, doc_date, start_date, end_date, created_at')
    .eq('created_by', user.id).in('category', ['claim', 'mc']).order('created_at', { ascending: false }).limit(50)
  const label = (s: string) => t[`req.${s === 'filed' ? 'approved' : s}` as Key] ?? s
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['me.requests']}</h1>
      <div className="btnrow" style={{ margin: '8px 0 12px' }}>
        <Link className="btn" href="/me/claim">+ {t['quick.claim']}</Link>
        <Link className="btn ghost" href="/me/mc">+ MC</Link>
      </div>
      {(data ?? []).length ? ((data ?? []) as any[]).map(d => (
        <div key={d.id} className="sb-card team-row">
          <span className="sb-ico" aria-hidden="true">{d.category === 'mc' ? '🩺' : '🧾'}</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="doc-title" style={{ display: 'block' }}>
              {d.category === 'mc'
                ? `${t['req.mc']} · ${dayLabel(d.start_date ?? d.doc_date, user.lang)}${d.end_date && d.end_date !== d.start_date ? ` – ${dayLabel(d.end_date, user.lang)}` : ''}`
                : `${t['req.claim']} · ${rm(Number(d.amount))}`}
            </span>
            {d.category === 'claim' ? <span className="cap">{d.note}</span> : null}
          </span>
          <span className={`pill ${PILL[d.status] ?? ''}`}>{label(d.status)}</span>
        </div>
      )) : <p className="cap">{t['req.none']}</p>}
    </div>
  )
}
