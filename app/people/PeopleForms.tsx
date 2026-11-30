'use client'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { GRANTABLE_TABS, LEVELS, ROLES, accessLevel } from '@/lib/access'
import { resetPassword, setActive, updateUser } from '../admin/actions'
import { addPerson, sendInvite } from './actions'

const wa = (phone: string) => { const d = phone.replace(/\D/g, ''); return d.startsWith('0') ? `6${d}` : d }
const inviteText = (name: string, link: string) =>
  `Hi ${name}, welcome to Mama Lek! Open this link to set up your login for our app (clock in, leave, roster):\n${link}`

function LevelPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="lvl-pick" role="radiogroup" aria-label="Level">
      {LEVELS.slice().reverse().map(l => (
        <label key={l.key} className={`lvl${value === l.key ? ' on' : ''}`}>
          <input type="radio" name="level" value={l.key} checked={value === l.key} onChange={() => onChange(l.key)} />
          <span><strong>{l.label}</strong><br /><span className="cap">{l.blurb}</span></span>
        </label>
      ))}
    </div>
  )
}

// The link to send, with WhatsApp and Copy.
export function LinkBox({ name, link, phone }: { name: string; link: string; phone: string }) {
  const [copied, setCopied] = useState(false)
  const text = inviteText(name, link)
  return (
    <div className="inv-box">
      <p className="cap" style={{ margin: '0 0 6px' }}>Their personal link (works once):</p>
      <code style={{ wordBreak: 'break-all' }}>{link}</code>
      <div className="btnrow" style={{ marginTop: 10 }}>
        <a className="btn" href={`https://wa.me/${phone ? wa(phone) : ''}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>
        <button type="button" className="btn ghost" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => {}); setCopied(true) }}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  )
}

export function AddPerson() {
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ name: '', level: 'crew', title: '', phone: '' })
  const [made, setMade] = useState<{ name: string; link: string; phone: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  const router = useRouter()
  if (!open) return <button type="button" className="btn" onClick={() => { setOpen(true); setMade(null) }}>+ Add</button>
  return (
    <div className="admin-card">
      <div className="card-head"><p className="rowlabel" style={{ margin: 0 }}>Add someone</p><button type="button" className="btn ghost" onClick={() => setOpen(false)}>Close</button></div>
      {made ? (
        <>
          <p className="cap"><strong>{made.name}</strong> is on the Team list as Not registered. Send them this link; they set their own email and password.</p>
          <LinkBox name={made.name} link={made.link} phone={made.phone} />
          <button type="button" className="btn ghost" style={{ marginTop: 10 }} onClick={() => setMade(null)}>Add another</button>
        </>
      ) : (
        <form onSubmit={e => {
          e.preventDefault()
          start(async () => {
            const r = await addPerson(f)
            setMsg(r.ok ? '' : r.message)
            if (r.ok && r.link) { setMade({ name: f.name, link: r.link, phone: f.phone }); setF({ name: '', level: 'crew', title: '', phone: '' }); router.refresh() }
          })
        }}>
          <p className="cap" style={{ marginTop: 0 }}>Name them and pick a level. Everyone still clocks in.</p>
          <input className="login-input" placeholder="Name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required />
          <p className="rowlabel" style={{ margin: '12px 0 6px' }}>What can they do?</p>
          <LevelPicker value={f.level} onChange={level => setF({ ...f, level })} />
          <input className="login-input" placeholder="Job title (optional), e.g. FOH Crew, Cook" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} style={{ marginTop: 10 }} />
          <input className="login-input" inputMode="tel" placeholder="Phone for WhatsApp (optional)" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} style={{ marginTop: 10 }} />
          {msg ? <p className="login-error">{msg}</p> : null}
          <button className="btn" type="submit" disabled={pending || !f.name.trim()} style={{ marginTop: 12, width: '100%' }}>{pending ? 'Adding…' : 'Add'}</button>
        </form>
      )}
    </div>
  )
}

// Not registered yet: their link, a new link, and the level they'll get.
export function InviteCard({ personId, name, phone, level, link }: { personId: number; name: string; phone: string; level: string; link: string | null }) {
  const [lvl, setLvl] = useState(level)
  const [current, setCurrent] = useState(link)
  const [msg, setMsg] = useState('')
  const [pending, start] = useTransition()
  return (
    <div className="admin-card">
      <p className="rowlabel">Not registered yet</p>
      <p className="cap" style={{ marginTop: 0 }}>{current ? 'They haven\'t opened their link yet. Send it again, or make a new one if it was lost.' : 'No invite sent yet. Pick their level and send them a link.'}</p>
      <LevelPicker value={lvl} onChange={setLvl} />
      {current ? <div style={{ marginTop: 10 }}><LinkBox name={name} link={current} phone={phone} /></div> : null}
      <button type="button" className={`btn${current ? ' ghost' : ''}`} style={{ marginTop: 10 }} disabled={pending} onClick={() => start(async () => {
        const r = await sendInvite(personId, lvl)
        setMsg(r.message)
        if (r.ok && r.link) setCurrent(r.link)
      })}>{current ? 'Make a new link' : 'Make invite link'}</button>
      {msg ? <p className="cap" style={{ marginTop: 8 }}>{msg}</p> : null}
    </div>
  )
}

export type LoginUser = { id: number; name: string; email: string; role: string; extra_tabs: string[]; telegram_id: number | null; active: boolean; can_send_bills: boolean | null }

// Login & access: everything about their login, nothing about their personal info.
export function LoginAccess({ user }: { user: LoginUser }) {
  const [role, setRole] = useState(user.role)
  const [extras, setExtras] = useState(user.extra_tabs)
  const [telegramId, setTelegramId] = useState(user.telegram_id ? String(user.telegram_id) : '')
  const [bills, setBills] = useState(user.can_send_bills !== false)
  const [result, setResult] = useState<{ ok: boolean; message: string; tempPassword?: string } | null>(null)
  const [pending, start] = useTransition()
  const router = useRouter()
  const run = (fn: () => Promise<{ ok: boolean; message: string; tempPassword?: string }>) => start(async () => { const r = await fn(); setResult(r); if (r.ok) router.refresh() })
  const toggle = (href: string) => setExtras(list => (list.includes(href) ? list.filter(t => t !== href) : [...list, href]))
  const fromRole = (href: string) => accessLevel({ role, extra_tabs: [] }, href) !== null
  return (
    <>
      {result ? (
        <div className="admin-card" role="status">
          <p className={result.ok ? 'rowlabel' : 'login-error'} style={{ margin: 0 }}>{result.message}</p>
          {result.tempPassword ? <><p className="cap" style={{ margin: '8px 0 4px' }}>Temporary password, shown only once. Send it to them privately; they choose their own at next login.</p><code>{result.tempPassword}</code></> : null}
        </div>
      ) : null}
      <div className="admin-card">
        <p className="rowlabel" style={{ marginBottom: 2 }}>Login ID</p>
        <p style={{ margin: '0 0 4px', fontWeight: 700 }}>{user.email}</p>
        <p className="cap" style={{ margin: 0 }}>{user.active ? 'Active. They log in with this email.' : 'Disabled. They can\'t log in.'}</p>
        <div className="btnrow" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <button className="btn ghost" type="button" disabled={pending} onClick={() => { if (confirm(`Reset ${user.name}'s password? They get logged out everywhere.`)) run(() => resetPassword(user.id)) }}>Reset password</button>
          {user.active
            ? <button className="btn danger" type="button" disabled={pending} onClick={() => { if (confirm(`Disable ${user.name}'s login? Their history stays.`)) run(() => setActive(user.id, false)) }}>Disable login</button>
            : <button className="btn ghost" type="button" disabled={pending} onClick={() => run(() => setActive(user.id, true))}>Enable login</button>}
        </div>
      </div>
      <div className="admin-card">
        <p className="rowlabel">Level</p>
        <select className="login-input" value={role} onChange={e => setRole(e.target.value)}>
          {ROLES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <p className="cap">{ROLES.find(r => r.key === role)?.blurb}</p>
        <p className="rowlabel" style={{ marginTop: 14 }}>Extra tabs for this person</p>
        <div className="admin-tabs">
          {GRANTABLE_TABS.map(tab => {
            const locked = fromRole(tab.href)
            return (
              <label key={tab.href} className="admin-tab">
                <input type="checkbox" checked={locked || extras.includes(tab.href)} disabled={locked} onChange={() => toggle(tab.href)} />
                {tab.label}
              </label>
            )
          })}
        </div>
        <p className="rowlabel" style={{ marginTop: 14 }}>Telegram bot</p>
        <input className="login-input" inputMode="numeric" placeholder="Telegram ID (numbers)" value={telegramId} onChange={e => setTelegramId(e.target.value)} />
        <label className="admin-tab" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={role === 'owner' || bills} disabled={role === 'owner'} onChange={() => setBills(b => !b)} />
          Can send bills to the bot (photos and PDFs)
        </label>
        <button className="btn" type="button" disabled={pending} style={{ marginTop: 12 }} onClick={() => run(() => updateUser(user.id, { role, extraTabs: extras, telegramId, canSendBills: bills }))}>Save</button>
      </div>
    </>
  )
}
