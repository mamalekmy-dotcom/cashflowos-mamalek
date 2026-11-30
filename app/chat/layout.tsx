import ComingSoon from '../_components/ComingSoon'

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return <ComingSoon href="/chat" title="Chat" text="Team chat opens here soon. Until then, use the WhatsApp group as usual.">{children}</ComingSoon>
}
