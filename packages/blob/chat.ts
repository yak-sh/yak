import { parseUrl } from '@yaks/fp'
import { bodyOf, type Streamed } from './stream.ts'
import { sentOnce } from '@yaks/outside/http'
import { mimeOf } from './mime.ts'
import { CallError } from '@yaks/tools/errors'

let invalid = (message: string) => new CallError('arguments', message)

export let uploadName = (name: unknown): string => {
  if (
    typeof name != 'string' || !name.trim() || name.length > 255 ||
    /[\p{Cc}/\\]/u.test(name) || name == '.' || name == '..'
  ) throw invalid('Supply the original filename, up to 255 characters.')
  return name
}

export let uploadMime = (
  type: string | null | undefined,
  name: string,
): string => {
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
  let url = parseUrl(value, previous)
  if (
    !url || url.protocol != 'https:' || url.username || url.password ||
    url.port || !url.hostname.endsWith('.oaiusercontent.com')
  ) throw invalid('Pass a native ChatGPT attachment with its download URL.')
  return url
}

/** Whether `value` is a file ChatGPT supplies from a conversation, which only
 * its file service may hand over. */
export let fromChat = (value: string): boolean => {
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
    return await sentOnce('attachment', send)(at, {
      redirect: 'manual',
      signal,
    })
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
