import { redirect } from 'next/navigation'

// People moved to Team (/people): personal info, login & access, and leave per person.
export default function OldPeople() {
  redirect('/people')
}
