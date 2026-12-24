'use client'

import { useRef, useState } from 'react'

// The bill's photo over the page, so it can be checked before deciding. A PDF, or a bill
// kept only in Drive, opens in a new tab instead.
export default function ViewBill({ src, link, name }: { src?: string; link?: string; name: string }) {
  const box = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!src) return link ? <a className="btn ghost" href={link} target="_blank" rel="noreferrer">📷 View bill</a> : null
  return (
    <>
      <button type="button" className="btn ghost" onClick={() => { setOpen(true); setFailed(false); box.current?.showModal() }}>📷 View bill</button>
      <dialog ref={box} className="bill-view" aria-label={`Photo of ${name}`} onClose={() => setOpen(false)} onClick={e => { if (e.target === box.current) box.current?.close() }}>
        <div className="btnrow">
          <a className="btn ghost" href={src} target="_blank" rel="noreferrer">Open full size</a>
          <button type="button" className="btn" onClick={() => box.current?.close()}>Close</button>
        </div>
        {open ? failed
          ? <p className="ac-lastrun">The photo link has timed out. Refresh the page and try again.{link ? <> Or <a href={link} target="_blank" rel="noreferrer">open it in Drive</a>.</> : null}</p>
          : <img src={src} alt={`Bill from ${name}`} onError={() => setFailed(true)} /> : null}
      </dialog>
    </>
  )
}
