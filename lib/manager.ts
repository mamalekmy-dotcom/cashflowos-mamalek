import 'server-only'
import { todayBoard } from './attendance-board'
import { liveDay } from './dashboard'
import { supabase } from './supabase'

// "Today at a glance" for a manager's Home: who's on / late / not in yet, sales so far
// vs the same day last week, bills waiting, OT waiting. Each part fails quietly.

export type Glance = {
  on: string[]; late: string[]; notYet: string[]; onBreak: string[]
  sales: number | null; lastWeek: number | null; salesError?: string
  bills: number; ot: number
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

export async function glance(today: string): Promise<Glance> {
  const [board, live, last, bills, ot] = await Promise.all([
    todayBoard(today).catch(() => null),
    liveDay(today).catch(() => ({ t: null, error: 'POS not reachable' })),
    supabase.from('daily_sales').select('net_sales').eq('sale_date', addDays(today, -7)).maybeSingle(),
    // Bills only (stock-*), including ones still waiting on a question.
    supabase.from('agent_actions').select('id', { count: 'exact', head: true }).eq('status', 'proposed').like('agent_key', 'stock%').gt('expires_at', new Date().toISOString()),
    supabase.from('ot_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ])
  const rows = board?.rows ?? []
  const names = (s: string) => rows.filter(r => r.status === s).map(r => r.name)
  return {
    on: names('in'), onBreak: names('break'), late: names('missing'), notYet: names('not_yet'),
    sales: live.t ? live.t.nett : null, salesError: live.error,
    lastWeek: last.data ? Number(last.data.net_sales) : null,
    bills: bills.count ?? 0, ot: ot.count ?? 0,
  }
}
