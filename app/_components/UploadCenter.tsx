'use client'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Clock } from 'lucide-react'
import { scanDocument, type ScanResult, type TwinView } from '@/app/scan/actions'
import { Spinner } from './PendingIcon'

// Bill uploads that keep going while staff move around the app. The Scan page hands
// its bills here; each shows a spinner with its step, a small bar says how many are
// left on any page, and when the batch is done a pop-up says what happened to each.

export type UploadJob = {
  id: string
  preview: string | null
  label: string
  stage: 'waiting' | 'sending' | 'reading' | 'done' | 'failed'
  message?: string
  state?: ScanResult['state']
  twin?: TwinView
}

// Green: in the stock sheet. Amber: read fine, waiting for an owner (or the finance bot
// is checking a possible duplicate). Red: duplicate or not recorded.
export const tone = (j: UploadJob) => (j.state === 'recorded' ? 'ok' : j.state === 'waiting' || j.state === 'check' || j.state === 'confirm' ? 'wait' : j.stage === 'done' && !j.state ? 'ok' : 'bad')
export const BADGE: Record<string, string> = { recorded: 'Recorded', waiting: 'Waiting for owner', check: 'Finance bot checking', confirm: 'Check the numbers', duplicate: 'Duplicate', error: 'Not recorded' }

export function ResultIcon({ j, size = 15 }: { j: UploadJob; size?: number }) {
  const t = tone(j)
  return t === 'ok' ? <CircleCheck size={size} strokeWidth={1.8} aria-hidden="true" /> : t === 'wait' ? <Clock size={size} strokeWidth={1.8} aria-hidden="true" /> : <CircleAlert size={size} strokeWidth={1.8} aria-hidden="true" />
}

// The earlier bill a new one matches: who sent it, when, and both photos side by side.
export function TwinCard({ j }: { j: UploadJob }) {
  if (!j.twin) return null
  const t = j.twin
  return (
    <div className={`twin-card ${tone(j)}`}>
      <div className="twin-pics">
        <figure>{j.preview ? <img src={j.preview} alt="New bill" /> : <span className="scan-pdf">PDF</span>}<figcaption>NEW</figcaption></figure>
        <figure>
          {t.photo ? <a href={t.photo} target="_blank" rel="noreferrer"><img src={t.photo} alt="Earlier bill" /></a>
            : t.link ? <a className="scan-pdf" href={t.link} target="_blank" rel="noreferrer">Open</a>
            : j.state === 'duplicate' && t.state.startsWith('same photo') && j.preview ? <img src={j.preview} alt="Earlier bill (same photo)" />
            : <span className="scan-pdf">No photo</span>}
          <figcaption>EARLIER</figcaption>
        </figure>
      </div>
      <p className="cap" style={{ margin: 0 }}>
        <strong>{t.label}</strong><br />
        {t.sentBy || t.at ? <>Sent before{t.sentBy ? ` by ${t.sentBy}` : ''}{t.at ? `, ${t.at}` : ''} · </> : null}{t.state}
      </p>
    </div>
  )
}
type Input = { id: string; preview: string | null; label: string; make: () => Promise<FormData> }
type Ctx = { jobs: UploadJob[]; send: (items: Input[]) => void; busy: boolean }

const UploadCtx = createContext<Ctx>({ jobs: [], send: () => {}, busy: false })
export const useUploads = () => useContext(UploadCtx)

export const STAGE_TEXT: Record<UploadJob['stage'], string> = {
  waiting: 'Waiting…', sending: 'Uploading…', reading: 'Reading the bill…', done: 'Done', failed: 'Not sent',
}

export default function UploadCenter({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<UploadJob[]>([])
  const [popup, setPopup] = useState<UploadJob[] | null>(null)
  const running = useRef(false)
  const queue = useRef<Input[]>([])
  const batch = useRef<string[]>([])
  const final = useRef<Record<string, UploadJob>>({})
  const busy = jobs.some(j => j.stage === 'waiting' || j.stage === 'sending' || j.stage === 'reading')

  const patch = (id: string, p: Partial<UploadJob>) => setJobs(all => all.map(j => (j.id === id ? { ...j, ...p } : j)))

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    while (queue.current.length) {
      const item = queue.current.shift()!
      patch(item.id, { stage: 'sending' })
      // The server uploads and reads in one call; after a few seconds it's reading.
      const timer = setTimeout(() => patch(item.id, { stage: 'reading' }), 2500)
      let res: ScanResult
      try {
        res = await scanDocument(await item.make())
      } catch {
        res = { ok: false, state: 'error', message: 'Could not send. Check the connection and send it again.' }
      }
      clearTimeout(timer)
      const stage = res.ok ? 'done' as const : 'failed' as const
      const done = { stage, message: res.message, state: res.state, twin: res.twin }
      final.current[item.id] = { id: item.id, preview: item.preview, label: item.label, ...done }
      patch(item.id, done)
    }
    running.current = false
    const ids = batch.current
    batch.current = []
    setPopup(ids.map(id => final.current[id]).filter(Boolean))
  }, [])

  const send = useCallback((items: Input[]) => {
    setJobs(all => [...all.filter(j => j.stage !== 'done' && j.stage !== 'failed'), ...items.map(i => ({ id: i.id, preview: i.preview, label: i.label, stage: 'waiting' as const }))])
    queue.current.push(...items)
    batch.current.push(...items.map(i => i.id))
    void run()
  }, [run])

  // Closing the tab or app would stop the upload: ask first.
  useEffect(() => {
    if (!busy) return
    const stop = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', stop)
    return () => window.removeEventListener('beforeunload', stop)
  }, [busy])

  const left = jobs.filter(j => j.stage === 'waiting' || j.stage === 'sending' || j.stage === 'reading').length
  const total = jobs.length

  return (
    <UploadCtx.Provider value={{ jobs, send, busy }}>
      {children}
      {busy ? (
        <div className="up-bar" role="status">
          <Spinner size={16} />
          <span>Uploading bills: {total - left + 1} of {total}. You can keep using the app.</span>
        </div>
      ) : null}
      {popup && popup.length ? (
        <div className="qs-backdrop" role="presentation" onClick={() => setPopup(null)}>
          <div className="qs-panel up-done" role="dialog" aria-modal="true" aria-label="Upload finished" onClick={e => e.stopPropagation()}>
            <p className="qs-title">
              {popup.every(j => j.state === 'recorded') ? `Done: ${popup.length} ${popup.length === 1 ? 'bill' : 'bills'} recorded` : `${popup.length} sent`}
            </p>
            <p className="cap up-sum">
              {(['recorded', 'waiting', 'check', 'confirm', 'duplicate', 'error'] as const).map(s => [s, popup.filter(j => (j.state ?? (j.stage === 'done' ? 'waiting' : 'error')) === s).length] as const)
                .filter(([, n]) => n).map(([s, n]) => `${n} ${BADGE[s].toLowerCase()}`).join(' · ')}
            </p>
            <div className="qs-list">
              {[...popup].sort((a, b) => ['bad', 'wait', 'ok'].indexOf(tone(a)) - ['bad', 'wait', 'ok'].indexOf(tone(b))).map(j => (
                <div key={j.id} className="qs-row" style={{ flexWrap: 'wrap' }}>
                  <span className={`qs-ico ${tone(j)}`}><ResultIcon j={j} size={20} /></span>
                  <span style={{ flex: 1 }}><strong>{j.label}</strong> <span className={`up-badge ${tone(j)}`}>{BADGE[j.state ?? ''] ?? (j.stage === 'done' ? 'Sent' : 'Not sent')}</span><span className="qs-sub">{j.message}</span></span>
                  {j.twin ? <div style={{ flexBasis: '100%' }}><TwinCard j={j} /></div> : null}
                </div>
              ))}
            </div>
            <button type="button" className="btn" style={{ width: '100%', marginTop: 14 }} onClick={() => setPopup(null)}>OK</button>
          </div>
        </div>
      ) : null}
    </UploadCtx.Provider>
  )
}
