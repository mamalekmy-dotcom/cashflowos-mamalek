'use client'
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

// Re-reads the page every few seconds while something on it is still waiting, so a bill
// turns green or red on its own when the owner decides. Stops when nothing is waiting.
export default function AutoRefresh({ when, every = 20000 }: { when: boolean; every?: number }) {
  const router = useRouter()
  useEffect(() => {
    if (!when) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') router.refresh() }, every)
    return () => clearInterval(t)
  }, [when, every, router])
  return null
}
