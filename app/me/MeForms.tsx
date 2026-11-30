'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { LANGS, type Dict } from '@/lib/i18n'
import { changePassword } from '../account/actions'
import { reportProblem, saveProfile, setLanguage, submitClaim, submitMC } from './actions'

type Result = { ok: boolean; message: string }

// Phone photos are big: shrink to a 1600px JPEG before sending. PDFs go as they are.
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  try {
    const img = new Image()
    img.src = URL.createObjectURL(file)
    await img.decode()
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.round(img.naturalWidth * scale)
    c.height = Math.round(img.naturalHeight * scale)
    c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height)
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.82))
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file
  } catch { return file }
}

function PhotoPick({ label, file, onFile, t, accept = 'image/*,application/pdf' }: { label: string; file: File | null; onFile: (f: File | null) => void; t: Dict; accept?: string }) {
  return (
    <label className="crew-photo">
      {file && file.type.startsWith('image/')
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={URL.createObjectURL(file)} alt="" />
        : <span aria-hidden="true">{file ? '📄' : '📷'}</span>}
      <span className="cap">{file ? `${t['common.changePhoto']} · ${label}` : `${t['common.addPhoto']} · ${label}`}</span>
      <input type="file" accept={accept} hidden onChange={async e => { const f = e.target.files?.[0]; onFile(f ? await shrink(f) : null) }} />
    </label>
  )
}

function useSend() {
  const [msg, setMsg] = useState<Result | null>(null)
  const [pending, start] = useTransition()
  return { msg, pending, run: (fn: () => Promise<Result>, after?: (r: Result) => void) => start(async () => { const r = await fn(); setMsg(r); after?.(r) }) }
}
const Msg = ({ r }: { r: Result | null }) => (r ? <p className={r.ok ? 'crew-ok' : 'login-error'}>{r.ok ? '✓ ' : ''}{r.message}</p> : null)

export function ProfileForm({ t, name, email, phone, photo, hasProfile }: { t: Dict; name: string; email: string; phone: string; photo: string | null; hasProfile: boolean }) {
  const [f, setF] = useState({ name, phone })
  const [pic, setPic] = useState<File | null>(null)
  const { msg, pending, run } = useSend()
  const router = useRouter()
  return (
    <form className="admin-card" onSubmit={e => {
      e.preventDefault()
      const form = new FormData()
      form.append('name', f.name); form.append('phone', f.phone)
      if (pic) form.append('photo', pic)
      run(() => saveProfile(form), r => { if (r.ok) { setPic(null); router.refresh() } })
    }}>
      <label className="crew-avatar-pick">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {pic ? <img src={URL.createObjectURL(pic)} alt="" /> : photo ? <img src={photo} alt="" /> : <span>{name.slice(0, 1).toUpperCase()}</span>}
        <span className="cap">{t['profile.photo']}</span>
        <input type="file" accept="image/*" hidden onChange={async e => { const x = e.target.files?.[0]; setPic(x ? await shrink(x) : null) }} />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 12 }}>{t['profile.name']}
        <input className="login-input" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} autoComplete="name" />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>{t['profile.email']}
        <input className="login-input" value={email} disabled />
      </label>
      <p className="cap" style={{ margin: '4px 0 0' }}>{t['profile.emailNote']}</p>
      {hasProfile ? (
        <label className="cap" style={{ display: 'block', marginTop: 10 }}>{t['profile.mobile']}
          <input className="login-input" inputMode="tel" placeholder="012-345 6789" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} autoComplete="tel" />
        </label>
      ) : null}
      <Msg r={msg} />
      <button className="btn" type="submit" disabled={pending} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.saving'] : t['common.save']}</button>
    </form>
  )
}

export function PasswordForm({ t, mustChange }: { t: Dict; mustChange: boolean }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const { msg, pending, run } = useSend()
  return (
    <form className="admin-card" onSubmit={e => { e.preventDefault(); run(() => changePassword(current, next), r => { if (r.ok) setTimeout(() => { window.location.href = '/login' }, 1200) }) }}>
      <p className="rowlabel">{t['profile.password']}</p>
      <input className="login-input" type="password" autoComplete="current-password" placeholder={t['profile.current']} value={current} onChange={e => setCurrent(e.target.value)} />
      <input className="login-input" type="password" autoComplete="new-password" placeholder={t['profile.new']} value={next} onChange={e => setNext(e.target.value)} style={{ marginTop: 10 }} />
      {mustChange ? <p className="login-error">⚠ {t['profile.password']}</p> : null}
      <Msg r={msg} />
      <button className="btn ghost" type="submit" disabled={pending || !current || next.length < 10} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.saving'] : t['profile.update']}</button>
    </form>
  )
}

export function LanguagePicker({ t, lang }: { t: Dict; lang: string }) {
  const [cur, setCur] = useState(lang)
  const [pending, start] = useTransition()
  const router = useRouter()
  return (
    <div className="chips" role="radiogroup" aria-label={t['me.language']}>
      {LANGS.map(l => (
        <button key={l.key} type="button" role="radio" aria-checked={cur === l.key} className={`chip${cur === l.key ? ' on' : ''}`} disabled={pending}
          onClick={() => start(async () => { const r = await setLanguage(l.key); if (r.ok) { setCur(l.key); router.refresh() } })}>{l.label}</button>
      ))}
    </div>
  )
}

export function SignOut({ t }: { t: Dict }) {
  return (
    <button type="button" className="btn ghost" style={{ width: '100%' }} onClick={async () => {
      await fetch('/api/logout', { method: 'POST' }).catch(() => null)
      window.location.href = '/login'
    }}>{t['me.signout']}</button>
  )
}

export function ClaimForm({ t, today }: { t: Dict; today: string }) {
  const [f, setF] = useState({ amount: '', note: '', date: today })
  const [photo, setPhoto] = useState<File | null>(null)
  const { msg, pending, run } = useSend()
  if (msg?.ok) return <div className="admin-card"><Msg r={msg} /><a className="btn ghost" href="/me/requests">{t['me.requests']} ›</a></div>
  return (
    <form className="admin-card" onSubmit={e => {
      e.preventDefault()
      const form = new FormData()
      Object.entries(f).forEach(([k, v]) => form.append(k, v))
      if (photo) form.append('photo', photo)
      run(() => submitClaim(form))
    }}>
      <label className="cap" style={{ display: 'block' }}>{t['claim.amount']}
        <input className="login-input crew-amount" inputMode="decimal" placeholder="0.00" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>{t['claim.note']}
        <input className="login-input" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>{t['claim.date']}
        <input className="login-input" type="date" max={today} value={f.date} onChange={e => setF({ ...f, date: e.target.value })} />
      </label>
      <div style={{ marginTop: 10 }}><PhotoPick t={t} label={t['claim.receipt']} file={photo} onFile={setPhoto} /></div>
      <Msg r={msg} />
      <button className="btn" type="submit" disabled={pending || !f.amount || !f.note || !photo} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.sending'] : t['claim.send']}</button>
    </form>
  )
}

export function MCForm({ t, today }: { t: Dict; today: string }) {
  const [f, setF] = useState({ from: today, to: today, note: '' })
  const [photo, setPhoto] = useState<File | null>(null)
  const { msg, pending, run } = useSend()
  if (msg?.ok) return <div className="admin-card"><Msg r={msg} /><a className="btn ghost" href="/me/requests">{t['me.requests']} ›</a></div>
  return (
    <form className="admin-card" onSubmit={e => {
      e.preventDefault()
      const form = new FormData()
      Object.entries(f).forEach(([k, v]) => form.append(k, v))
      if (photo) form.append('photo', photo)
      run(() => submitMC(form))
    }}>
      <div className="crew-two">
        <label className="cap">{t['mc.from']}<input className="login-input" type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value, to: f.to < e.target.value ? e.target.value : f.to })} /></label>
        <label className="cap">{t['mc.to']}<input className="login-input" type="date" min={f.from} value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></label>
      </div>
      <div style={{ marginTop: 10 }}><PhotoPick t={t} label={t['mc.photo']} file={photo} onFile={setPhoto} /></div>
      <Msg r={msg} />
      <button className="btn" type="submit" disabled={pending || !photo} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.sending'] : t['mc.send']}</button>
    </form>
  )
}

export function ProblemForm({ t }: { t: Dict }) {
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const { msg, pending, run } = useSend()
  if (msg?.ok) return <div className="admin-card"><Msg r={msg} /></div>
  return (
    <form className="admin-card" onSubmit={e => {
      e.preventDefault()
      const form = new FormData()
      form.append('note', note)
      if (photo) form.append('photo', photo)
      run(() => reportProblem(form))
    }}>
      <label className="cap" style={{ display: 'block' }}>{t['problem.what']}
        <textarea className="login-input" rows={4} value={note} onChange={e => setNote(e.target.value)} />
      </label>
      <div style={{ marginTop: 10 }}><PhotoPick t={t} label={t['problem.photo']} file={photo} onFile={setPhoto} accept="image/*" /></div>
      <Msg r={msg} />
      <button className="btn" type="submit" disabled={pending || note.trim().length < 3} style={{ width: '100%', marginTop: 12 }}>{pending ? t['common.sending'] : t['problem.send']}</button>
    </form>
  )
}
