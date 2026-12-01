import { NextResponse } from 'next/server'
import { requireTab } from '@/lib/auth'
import { todayISO } from '@/lib/records'
import { clockHistory, rangeOf } from '@/lib/clock-history'

export const dynamic = 'force-dynamic'

const KIND: Record<string, string> = { in: 'In', out: 'Out', break_out: 'Break start', break_in: 'Back from break' }
const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

// Clock history as a CSV that opens in Excel: totals per person first, then every punch.
export async function GET(req: Request) {
  await requireTab('/team')
  const u = new URL(req.url)
  const { from, to } = rangeOf(u.searchParams.get('from') ?? undefined, u.searchParams.get('to') ?? undefined, todayISO())
  const person = /^\d+$/.test(u.searchParams.get('person') ?? '') ? Number(u.searchParams.get('person')) : null
  const h = await clockHistory(from, to, person)
  const when = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
  const lines = [
    [`Clock history ${from} to ${to}`],
    [],
    ['Name', 'Staff no', 'Days present', 'Hours', 'Approved OT hours', 'Checks'],
    ...h.totals.map(t => [t.name, t.staffNo, t.days, (t.minutes / 60).toFixed(2), t.ot, t.checks.join('; ')]),
    [],
    ['Date and time', 'Name', 'Staff no', 'Punch', 'Metres from shop', 'Map'],
    ...[...h.rows].reverse().map(r => [when(r.punched_at), h.nameOf(r.user_id), h.staffNo(r.user_id), KIND[r.kind] ?? r.kind, r.distance_m ?? '', r.lat != null && r.lng != null ? `https://www.google.com/maps?q=${r.lat},${r.lng}` : '']),
  ]
  const csv = '﻿' + lines.map(l => l.map(cell).join(',')).join('\r\n')
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="clock-history_${from}_to_${to}.csv"`,
    },
  })
}
