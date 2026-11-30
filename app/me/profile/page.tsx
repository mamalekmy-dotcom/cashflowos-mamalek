import Link from 'next/link'
import { crewContext } from '@/lib/crew'
import { supabase } from '@/lib/supabase'
import { PasswordForm, ProfileForm } from '../MeForms'

export const dynamic = 'force-dynamic'

export default async function Profile() {
  const { user, t } = await crewContext()
  const [{ data: person }, photo] = await Promise.all([
    supabase.from('hr_people').select('phone').eq('user_id', user.id).maybeSingle(),
    user.photo_path ? supabase.storage.from('vault').createSignedUrl(user.photo_path, 3600).then(r => r.data?.signedUrl ?? null) : Promise.resolve(null),
  ])
  return (
    <div className="doc-page">
      <p className="cap" style={{ margin: 0 }}><Link href="/me">{t['common.back']}</Link></p>
      <h1 className="ph">{t['profile.title']}</h1>
      <p className="cap">{t['profile.sub']}</p>
      <ProfileForm t={t} name={user.name} email={user.email} phone={person?.phone ?? ''} photo={photo} hasProfile={Boolean(person)} />
      <PasswordForm t={t} mustChange={user.must_change_password} />
    </div>
  )
}
