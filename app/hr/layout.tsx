import ComingSoon from '../_components/ComingSoon'

export default function HRLayout({ children }: { children: React.ReactNode }) {
  return <ComingSoon href="/hr" title="HR (leave)" text="Applying for leave and checking your days left opens here soon. Until then, ask your manager as usual.">{children}</ComingSoon>
}
