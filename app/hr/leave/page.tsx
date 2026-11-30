import { redirect } from 'next/navigation'

// Leave approvals live on the Leave page now (tab "To approve").
export default function OldLeave() {
  redirect('/hr?tab=approve')
}
