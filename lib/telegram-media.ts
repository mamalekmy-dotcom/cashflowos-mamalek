import 'server-only'

// Sends a few photos or PDFs to a chat, each with a short caption (e.g. "NEW" and
// "EARLIER" for a possible duplicate). Photos go together as one album; PDFs, or a mix,
// go one by one. Files that couldn't be loaded are skipped. Never throws.
type File = { caption: string; base64: string | null; mime: string }

const url = (method: string) => {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim()
  return token ? `https://api.telegram.org/bot${token}/${method}` : null
}
const isPhoto = (mime: string) => /^image\/(jpeg|png|webp)$/.test(mime)
const blob = (f: File) => new Blob([Buffer.from(f.base64!, 'base64')], { type: f.mime })
const name = (f: File, i: number) => `bill-${i + 1}.${f.mime === 'application/pdf' ? 'pdf' : f.mime.split('/')[1] || 'jpg'}`

export async function sendFiles(chatId: number | string, files: File[]): Promise<void> {
  const list = files.filter(f => f.base64)
  if (!list.length) return
  try {
    if (list.length > 1 && list.every(f => isPhoto(f.mime))) {
      const api = url('sendMediaGroup')
      if (!api) return
      const form = new FormData()
      form.append('chat_id', String(chatId))
      form.append('media', JSON.stringify(list.map((f, i) => ({ type: 'photo', media: `attach://f${i}`, caption: f.caption }))))
      list.forEach((f, i) => form.append(`f${i}`, blob(f), name(f, i)))
      const res = await fetch(api, { method: 'POST', body: form })
      if (!res.ok) console.error('[CFO] sendMediaGroup failed:', (await res.json().catch(() => ({}))).description || res.status)
      return
    }
    for (const [i, f] of list.entries()) {
      const photo = isPhoto(f.mime)
      const api = url(photo ? 'sendPhoto' : 'sendDocument')
      if (!api) return
      const form = new FormData()
      form.append('chat_id', String(chatId))
      form.append('caption', f.caption)
      form.append(photo ? 'photo' : 'document', blob(f), name(f, i))
      const res = await fetch(api, { method: 'POST', body: form })
      if (!res.ok) console.error('[CFO] send file failed:', (await res.json().catch(() => ({}))).description || res.status)
    }
  } catch (e) {
    console.error('[CFO] sendFiles threw:', e)
  }
}
