import { redirect } from 'next/navigation'

// Moved to Team (/people/<id>).
export default async function OldPerson({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/people/${(await params).id}`)
}
