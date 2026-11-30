import { levelName } from '@/lib/access'
import { inviteByToken } from '@/lib/invites'
import JoinForm from './JoinForm'

export const dynamic = 'force-dynamic'

// A personal invite link (lib/invites.ts). Open without a login (proxy.ts), but only
// with a link an owner made for this one person.
export default async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const invite = await inviteByToken(token)
  return (
    <div className="login-wrap">
      <div className="login-card" style={{ maxWidth: 420 }}>
        <div className="brand" style={{ marginBottom: 8 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="logo" src="/icons/logo.png" alt="" /> Mama Lek
        </div>
        {invite ? (
          <JoinForm token={token} name={invite.name} phone={invite.phone} role={`${levelName(invite.level)}${invite.title ? ` · ${invite.title}` : ''}`} />
        ) : (
          <>
            <h1 className="ph" style={{ fontSize: 18 }}>This link doesn&apos;t work any more</h1>
            <p className="cap">It was used already, or a newer link was sent. Ask your manager for your invite link.</p>
          </>
        )}
      </div>
    </div>
  )
}
