import { bodyOf, mimeOf, type Streamed } from '@yaks/blob'
import { labelKey, openedWith, signedWith } from '@yaks/secrets/signed'
import { CallError } from '@yaks/tools/errors'

export let UPLOAD_PATH = '/api/upload'
export let UPLOAD_LIMIT = 100 * 1024 * 1024
export let UPLOAD_LIFETIME = 10 * 60_000

export type BinaryFile = {
  name: string
  mime: string
  sha: string
  bytes: number
}

export type UploadTicket = {
  space: string
  app: string
  person: string
  actor?: string
  instrument?: string
  until: number
  file: BinaryFile
}

let key = (secret: string) => labelKey(secret, 'yaks.app/connector-upload')

export let signUpload = async (secret: string, ticket: UploadTicket) =>
  signedWith(await key(secret), ticket)

export let openUpload = async (secret: string, token: string, now: number) => {
  if (token.length > 4096) return null
  let ticket = await openedWith<UploadTicket>(await key(secret), token)
  return ticket && ticket.until > now ? ticket : null
}

let invalid = (message: string) => new CallError('arguments', message)

export let uploadName = (name: unknown) => {
  if (
    typeof name != 'string' || !name.trim() || name.length > 255 ||
    /[\p{Cc}/\\]/u.test(name) || name == '.' || name == '..'
  ) throw invalid('Supply the original filename, up to 255 characters.')
  return name
}

export let uploadMime = (type: string | null | undefined, name: string) => {
  let mime = type?.split(';')[0].trim().toLowerCase()
  return mime && mime != 'application/octet-stream' ? mime : mimeOf(name)
}

export type ChatFile = {
  download_url: string
  file_id: string
  mime_type?: string
  file_name?: string
}

// Only the chat host's file service may supply the bytes. Recheck each
// redirect and never forward credentials or keep the temporary address.
let fileUrl = (value: string, previous?: URL) => {
  let url = URL.parse(value, previous)
  if (
    !url || url.protocol != 'https:' || url.username || url.password ||
    url.port || !url.hostname.endsWith('.oaiusercontent.com')
  ) throw invalid('Pass a native ChatGPT attachment with its download URL.')
  return url
}

/** Whether `value` is a file ChatGPT supplies from a conversation, which only
 * its file service may hand over. */
export let fromChat = (value: string) => {
  try {
    fileUrl(value)
    return true
  } catch {
    return false
  }
}

let dispositionName = (headers: Headers) => {
  let disposition = headers.get('content-disposition') ?? ''
  let encoded = disposition.match(/(?:^|;)\s*filename\*=UTF-8'[^']*'([^;]+)/i)
    ?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch { /* Try the filename parameter if the encoding is invalid. */ }
  }
  let plain = disposition.match(
    /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i,
  )
  return plain?.[1] ?? plain?.[2]?.trim()
}

let download = async (
  send: typeof fetch,
  at: URL,
  signal: AbortSignal,
): Promise<Response> => {
  try {
    return await send(at, { redirect: 'manual', signal })
  } catch {
    // Fetch errors can include the credential in the temporary URL.
    throw new Error('ChatGPT attachment download failed.')
  }
}

export let downloadChatFile = async (
  file: Omit<ChatFile, 'file_id'>,
  fallbackName: string | undefined,
  send: typeof fetch = fetch,
): Promise<{ body: Streamed; name: string; mime: string }> => {
  let at = fileUrl(file.download_url)
  let signal = AbortSignal.timeout(45_000)
  for (let i = 0; i <= 3; i++) {
    let response = await download(send, at, signal)
    let location = response.headers.get('location')
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      await response.body?.cancel()
      at = fileUrl(location, at)
      continue
    }
    if (response.ok && response.status == 200 && response.body) {
      try {
        let name = uploadName(
          file.file_name || fallbackName || dispositionName(response.headers),
        )
        let mime = uploadMime(
          file.mime_type || response.headers.get('content-type'),
          name,
        )
        let encoded = response.headers.get('content-encoding')
        return {
          body: encoded && encoded != 'identity'
            ? { stream: response.body }
            : bodyOf(response),
          name,
          mime,
        }
      } catch (error) {
        await response.body.cancel()
        throw error
      }
    }
    await response.body?.cancel()
    if (response.status >= 500) {
      throw new Error(
        `ChatGPT attachment download returned ${response.status}.`,
      )
    }
    throw invalid(
      'ChatGPT could not provide the file. Select the attachment again.',
    )
  }
  throw invalid('ChatGPT redirected the attachment download too many times.')
}
