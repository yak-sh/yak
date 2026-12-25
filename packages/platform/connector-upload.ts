import { labelKey, openedWith, signedWith } from '@yaks/secrets/signed'
export {
  type ChatFile,
  downloadChatFile,
  fromChat,
  uploadMime,
  uploadName,
} from '@yaks/blob/chat'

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

export let signUpload = async (
  secret: string,
  ticket: UploadTicket,
): Promise<string> => signedWith(await key(secret), ticket)

export let openUpload = async (
  secret: string,
  token: string,
  now: number,
): Promise<UploadTicket | null> => {
  if (token.length > 4096) return null
  let ticket = await openedWith<UploadTicket>(await key(secret), token)
  return ticket && ticket.until > now ? ticket : null
}
