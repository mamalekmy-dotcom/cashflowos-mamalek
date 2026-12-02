'use client'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck } from 'lucide-react'
import { scanDocument } from '@/app/scan/actions'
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
      let res: { ok: boolean; message: string }
      try {
        res = await scanDocument(await item.make())
      } catch {
        res = { ok: false, message: 'Could not send. Check the connection and send it again.' }
      }
      clearTimeout(timer)
      const stage = res.ok ? 'done' as const : 'failed' as const
      final.current[item.id] = { id: item.id, preview: item.preview, label: item.label, stage, message: res.message }
      patch(item.id, { stage, message: res.message })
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
              {popup.every(j => j.stage === 'done') ? `Done: ${popup.length} ${popup.length === 1 ? 'bill' : 'bills'} uploaded` : `Finished, ${popup.filter(j => j.stage !== 'done').length} need a look`}
            </p>
            <div className="qs-list">
              {popup.map(j => (
                <div key={j.id} className="qs-row">
                  <span className={`qs-ico${j.stage === 'done' ? ' ok' : ' bad'}`}>
                    {j.stage === 'done' ? <CircleCheck size={20} strokeWidth={1.7} aria-hidden="true" /> : <CircleAlert size={20} strokeWidth={1.7} aria-hidden="true" />}
                  </span>
                  <span><strong>{j.label}</strong><span className="qs-sub">{j.message}</span></span>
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
