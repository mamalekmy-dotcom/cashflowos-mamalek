import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/auth'
import { posFieldProbe } from '@/lib/geniuspos'

// TEMPORARY owner-only check (2 Dec 2026): receipt field names, to find the sales channel.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  await requireOwner()
  const day = new URL(req.url).searchParams.get('day') ?? '2026-12-01'
  return NextResponse.json(await posFieldProbe(day))
}
