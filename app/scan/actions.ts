'use server'

import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { getCurrentUser } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { readImage } from '@/lib/vision'
import { confirmAmounts, proposeFix, readScannedBill, runScanPipeline, type AmountLine, type ScanState, type Twin } from '@/lib/stock-pipeline'
import { rememberFile, seenBefore } from '@/lib/seen-files'
import { billToDrive } from '@/lib/invoice-drive'

type Result = { ok: boolean; message: string }
// What the staff member sees on each photo: green recorded, amber waiting or check, red
// duplicate or error, and for a duplicate the earlier bill (with its photo when we have it).
export type TwinView = { label: string; sentBy: string; at: string; state: string; photo?: string; link?: string }
export type ScanResult = Result & { state: ScanState; twin?: TwinView }

const whenKL = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')
async function twinView(t: Twin | undefined): Promise<TwinView | undefined> {
  if (!t) return undefined
  const signed = t.storagePath ? await supabase.storage.from('vault').createSignedUrl(t.storagePath, 3600) : null
  return { label: t.label, sentBy: t.sentBy, at: whenKL(t.at), state: t.state, photo: signed?.data?.signedUrl, link: t.driveLink }
}

const MAX_BYTES = 8 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
const asDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null)

// Anyone logged in can scan. Nothing reaches the P&L until an owner accepts it in
// Doc Center, and nothing reaches the stock sheet until an owner taps Approve on
// Telegram. A PDF that isn't a supplier bill is stored unread, for an owner to type up.
export async function scanDocument(form: FormData): Promise<ScanResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, state: 'error', message: 'Please log in again.' }
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) return { ok: false, state: 'error', message: 'Take a photo or choose a file.' }
  if (file.size > MAX_BYTES) return { ok: false, state: 'error', message: 'That file is over 8 MB.' }
  if (!ALLOWED.has(file.type)) return { ok: false, state: 'error', message: 'Use a photo or PDF.' }

  // The exact same photo or file sent before (the phone sends a fingerprint of the originals).
  const hash = String(form.get('hash') || '').replace(/[^a-f0-9]/g, '').slice(0, 64)
  const seenKey = hash.length === 64 ? `app:${hash}` : ''
  const seen = await seenBefore(seenKey)
  if (seen) {
    return {
      ok: false, state: 'duplicate', message: 'Duplicate: this exact photo was already sent. Nothing was added.',
      twin: { label: seen.label ?? 'a bill', sentBy: seen.sent_by ?? '', at: whenKL(seen.created_at), state: 'same photo, already sent' },
    }
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const path = `scans/${randomUUID()}`
  const { error: uploadError } = await supabase.storage.from('vault').upload(path, bytes, { contentType: file.type })
  if (uploadError) return { ok: false, state: 'error', message: 'Could not save the file. Try again.' }

  // A supplier bill also goes to the owner on Telegram, item by item, for the stock sheet.
  // It is still filed here, so Doc Center keeps every scan.
  const bill = await readScannedBill(bytes.toString('base64'), file.type)
  if (bill) {
    const { data: doc, error } = await supabase.from('documents').insert({
      kind: 'invoice',
      category: 'supplier',
      merchant: bill.supplier || null,
      doc_date: bill.date || null,
      amount: bill.total,
      storage_path: path,
      mime: file.type,
      created_by: user.id,
    }).select('id').single()
    if (error || !doc) return { ok: false, state: 'error', message: error?.message ?? 'Could not save the scan.' }
    // Remembered first, so the same photo sent again is caught even if the next step fails.
    await rememberFile(seenKey, `${bill.supplier || 'bill'} RM ${bill.total ?? '?'}`, user.name)
    // When the stock sheet can't be reached the bill is still saved: tell staff so they
    // don't send it again, and leave it for the owner.
    const result = await runScanPipeline({ bill, mime: file.type, storagePath: path, scanDocId: doc.id, staffName: user.name })
      .catch(e => {
        console.error('[CFO] scan pipeline failed:', e)
        return { state: 'waiting' as const, text: `Saved: ${bill.supplier || 'the bill'} RM ${bill.total ?? '?'}. The stock sheet is not answering right now, so the owner will record it. Don't send it again.`, twin: undefined }
      })
    // Kept on the scan so the Scan page shows the same colour later. A sure duplicate is
    // marked rejected so nobody accepts it into the P&L by mistake.
    const twin = result.twin ? { label: result.twin.label, sentBy: result.twin.sentBy, at: result.twin.at, state: result.twin.state, storagePath: result.twin.storagePath, driveLink: result.twin.driveLink } : null
    await supabase.from('documents').update({
      scan_state: result.state, scan_note: result.text, twin,
      ...(result.state === 'duplicate' ? { status: 'rejected', note: result.text } : {}),
    }).eq('id', doc.id)
    revalidatePath('/scan')
    revalidatePath('/docs')
    return { ok: result.state !== 'error' && result.state !== 'duplicate', state: result.state, message: result.text, twin: await twinView(result.twin) }
  }

  const read = file.type.startsWith('image/') ? await readImage(bytes.toString('base64'), file.type) : null
  const { data: matched } = read?.merchant
    ? await supabase.from('suppliers').select('id').ilike('name', `%${read.merchant.replace(/[%_]/g, '')}%`).limit(1)
    : { data: null }

  const { error } = await supabase.from('documents').insert({
    kind: read?.kind === 'receipt' ? 'receipt' : read?.kind === 'invoice' ? 'invoice' : 'other',
    supplier_id: matched?.[0]?.id ?? null,
    merchant: read?.merchant ?? null,
    doc_date: read?.date ?? null,
    amount: read?.amount ?? null,
    storage_path: path,
    mime: file.type,
    created_by: user.id,
  })
  if (error) return { ok: false, state: 'error', message: error.message }
  await rememberFile(seenKey, `${read?.merchant || 'document'}${read?.amount ? ` RM ${read.amount}` : ''}`, user.name)
  // A bill with an amount (cleaning, repairs…) goes to Drive by supplier as well.
  if (read?.merchant && typeof read.amount === 'number' && read.amount > 0) {
    await billToDrive({ base64: bytes.toString('base64'), mime: file.type, date: read.date, printed: read.merchant, total: read.amount })
  }
  revalidatePath('/scan')
  revalidatePath('/docs')
  const unsure = !read || read.confidence === 'low'
  return { ok: true, state: 'waiting', message: unsure ? 'Saved. An owner will check the details.' : `Read ${read.merchant ?? 'document'}, RM ${read.amount}. Waiting for an owner.` }
}

export async function submitClaim(amount: number, note: string, date: string): Promise<Result> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, message: 'Please log in again.' }
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: 'Enter the amount.' }
  if (!note.trim()) return { ok: false, message: 'Say what the claim is for.' }
  const { error } = await supabase.from('documents').insert({
    kind: 'claim',
    category: 'claim',
    amount,
    note: note.trim(),
    doc_date: asDate(date),
    created_by: user.id,
  })
  if (error) return { ok: false, message: error.message }
  revalidatePath('/scan')
  revalidatePath('/docs')
  return { ok: true, message: 'Claim sent to the owners.' }
}

// Who may check or fix a scanned bill's numbers: whoever scanned it, or an owner or manager.
async function mayTouch(scanDocId: unknown): Promise<{ name: string; role: string } | null> {
  const user = await getCurrentUser()
  if (!user) return null
  if (user.role === 'owner' || user.role === 'manager') return user
  if (!scanDocId) return null
  const { data } = await supabase.from('documents').select('created_by').eq('id', Number(scanDocId)).maybeSingle()
  return data?.created_by === user.id ? user : null
}

// A handwritten bill's numbers, checked against the paper. `edit` null means "Correct".
export async function checkAmounts(draftId: number, edit: { lines: AmountLine[]; total: number } | null): Promise<ScanResult> {
  const { data: row } = await supabase.from('agent_actions').select('payload').eq('id', draftId).eq('agent_key', 'stock-draft').maybeSingle()
  const user = await mayTouch(row?.payload?.scanDocId)
  if (!user) return { ok: false, state: 'error', message: 'Only the person who scanned it, or an owner, can check it.' }
  const res = await confirmAmounts(draftId, edit, user.name).catch(e => {
    console.error('[CFO] amount check failed:', e)
    return { state: 'error' as const, text: 'The stock sheet is busy. Nothing changed, try again in a minute.' }
  })
  revalidatePath('/scan')
  return { ok: res.state !== 'error', state: res.state, message: res.text }
}

// A recorded bill with a wrong amount: sent to an owner to approve (an owner's own fix
// goes straight in).
export async function askFix(receiptId: number, lines: AmountLine[], total: number, reason: string): Promise<Result> {
  const { data: row } = await supabase.from('agent_actions').select('payload').eq('id', receiptId).eq('agent_key', 'stock-receipt').maybeSingle()
  const user = await mayTouch(row?.payload?.scanDocId)
  if (!user) return { ok: false, message: 'Only the person who scanned it, or an owner, can fix it.' }
  const res = await proposeFix({ receiptId, lines, total, reason, by: user.name, owner: user.role === 'owner' }).catch(e => {
    console.error('[CFO] fix failed:', e)
    return { ok: false, message: 'Could not save the fix. Try again.' }
  })
  revalidatePath('/scan')
  return res
}
