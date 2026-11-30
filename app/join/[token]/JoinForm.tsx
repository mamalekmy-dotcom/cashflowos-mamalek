'use client'
import { useState, useTransition } from 'react'
import Link from 'next/link'
import { signUp } from './actions'

export default function JoinForm({ token, name, phone, role }: { token: string; name: string; phone: string; role: string }) {
  const [f, setF] = useState({ fullName: name, email: '', password: '', confirm: '', phone })
  const [error, setError] = useState('')
  const [done, setDone] = useState<string | null>(null)
  const [pending, run] = useTransition()
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))

  if (done) {
    return (
      <>
        <h1 className="ph" style={{ fontSize: 18 }}>You&apos;re registered 🎉</h1>
        <p className="cap">Log in with your email <b>{done}</b> and the password you chose.</p>
        <Link className="btn" href="/login" style={{ display: 'block', textAlign: 'center', marginTop: 12 }}>Go to log in</Link>
      </>
    )
  }

  return (
    <form onSubmit={e => {
      e.preventDefault()
      setError('')
      if (f.password !== f.confirm) { setError('The two passwords are not the same.'); return }
      run(async () => {
        const res = await signUp(token, { fullName: f.fullName, email: f.email, password: f.password, phone: f.phone })
        if (res.ok && res.loginId) setDone(res.loginId)
        else setError(res.message)
      })
    }}>
      <h1 className="ph" style={{ fontSize: 18, marginBottom: 4 }}>Welcome to Mama Lek</h1>
      <p className="cap" style={{ marginTop: 0 }}>You were added as <b>{role}</b>. Set up your login for the app.</p>
      <label className="cap">Full name<input className="login-input" value={f.fullName} onChange={set('fullName')} autoComplete="name" required /></label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>Email (you log in with this)
        <input className="login-input" type="email" value={f.email} onChange={set('email')} autoCapitalize="none" autoComplete="email" required />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>Password (8+ characters)
        <input className="login-input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>Type the password again
        <input className="login-input" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required />
      </label>
      <label className="cap" style={{ display: 'block', marginTop: 10 }}>Phone number
        <input className="login-input" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} autoComplete="tel" placeholder="012-345 6789" required />
      </label>
      {error ? <p className="login-error">{error}</p> : null}
      <button className="btn" type="submit" disabled={pending} style={{ width: '100%', marginTop: 14 }}>{pending ? 'Setting up…' : 'Create my login'}</button>
    </form>
  )
}
