import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireHRAdmin } from '@/lib/hr/guard'
import { balances, type LedgerRow } from '@/lib/hr/rules'
import { todayISO } from '@/lib/records'
import { supabase } from '@/lib/supabase'
import AdjustLeave, { type AdminReq, type AdminAdj } from './AdjustLeave'

export const dynamic = 'force-dynamic'

const TYPES = ['AL', 'CL', 'UPL', 'MC']

// The owner's view of one person's leave for the year: balance per type, every leave
// (add / edit dates / remove), and days added or taken away with the reason.
export default async function AdjustPersonLeave({ params }: { params: Promise<{ id: string }> }) {
  await requireHRAdmin()
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const today = todayISO()
  const year = Number(today.slice(0, 4))
  const [{ data: person }, { data: types }, { data: ledger }, { data: reqs }, { data: users }] = await Promise.all([
    supabase.from('hr_people').select('id, full_name, preferred_name, department').eq('id', id).maybeSingle(),
    supabase.from('hr_leave_types').select('code, name').in('code', TYPES),
    supabase.from('hr_leave_ledger').select('id, leave_type, year, delta, kind, note, created_at, created_by').eq('person_id', id).eq('year', year),
    supabase.from('hr_leave_requests').select('id, leave_type, start_date, end_date, days, status, reason, decision_note, created_by, decided_by, decided_at').eq('person_id', id).gte('end_date', `${year}-01-01`).lte('start_date', `${year}-12-31`).order('start_date', { ascending: false }),
    supabase.from('app_users').select('id, name'),
  ])
  if (!person) notFound()
  const name = person.preferred_name || person.full_name
  const nameOf = (uid: number | null) => (uid ? ((users ?? []) as any[]).find(u => u.id === uid)?.name ?? '' : '')
  const typeName = (c: string) => ((types ?? []) as any[]).find(t => t.code === c)?.name ?? c
  const pending = ((reqs ?? []) as any[]).filter(r => r.status === 'pending').map(r => ({ leave_type: r.leave_type, start_date: r.start_date, days: Number(r.days) }))
  const bal = balances((ledger ?? []) as LedgerRow[], pending, year, TYPES)
  const list: AdminReq[] = ((reqs ?? []) as any[]).map(r => ({
    id: r.id, type: r.leave_type, typeName: typeName(r.leave_type), start: r.start_date, end: r.end_date, days: Number(r.days), status: r.status,
    reason: r.reason ?? '', note: r.decision_note ?? '', by: nameOf(r.decided_by), addedBy: nameOf(r.created_by),
  }))
  const adj: AdminAdj[] = ((ledger ?? []) as any[]).filter(l => l.kind === 'adjustment' || l.kind === 'entitlement').map(l => ({
    id: l.id, type: typeName(l.leave_type), delta: Number(l.delta), kind: l.kind, note: l.note ?? '', when: String(l.created_at).slice(0, 10), by: nameOf(l.created_by),
  })).sort((a, b) => b.when.localeCompare(a.when))

  return (
    <div className="pnl-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/hr?tab=team">Back to Leave</Link></p>
      <h1 className="ph">{name}&apos;s leave {year}</h1>
      <p className="cap">{person.department || 'No department'} · changes here show in {name}&apos;s My leave with your name and the reason.</p>
      <div className="pnl-kpis">
        {bal.map(b => (
          <div key={b.leave_type}><small>{typeName(b.leave_type)}</small><b>{b.leave_type === 'UPL' ? `${b.used} taken` : `${b.available} left`}</b>
            <small>{b.leave_type === 'UPL' ? 'no balance' : `of ${b.entitled} · ${b.used} taken${b.pending ? ` · ${b.pending} waiting` : ''}`}</small></div>
        ))}
      </div>
      <AdjustLeave personId={id} name={name} today={today} types={TYPES.map(c => ({ code: c, name: typeName(c) }))} list={list} adj={adj} />
    </div>
  )
}
