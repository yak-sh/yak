// Files in and out of a conversation. In: photos and screenshots from the
// library, a photo from the camera, and any file from Files (a PDF, a
// document), each copied where the phone keeps the app's own files until its
// message is taken, so a message waiting for the network still has them after
// the app is closed. Out: a file a line links to is fetched with the person's
// session and opened in iOS's own viewer, which shares it or saves it to
// Files.
import { Directory, File, Paths } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import * as Sharing from 'expo-sharing'
import type { Carried } from '@yaks/operator/operator-message'

// Where files waiting to go are kept, one folder for each message.
let waiting = (request: string) =>
  new Directory(Paths.document, 'outbox', request)

let keep = async (
  request: string,
  from: File,
  name: string,
  type: string,
): Promise<Carried> => {
  let at = waiting(request)
  at.create({ intermediates: true, idempotent: true })
  let to = new File(at, `${crypto.randomUUID()}-${name}`)
  await from.copy(to)
  return { uri: to.uri, name, type, size: to.size ?? undefined }
}

let picture = (request: string) => (a: ImagePicker.ImagePickerAsset) => {
  let name = a.fileName ?? `Photo.${a.mimeType == 'image/png' ? 'png' : 'jpg'}`
  return keep(request, new File(a.uri), name, a.mimeType ?? 'image/jpeg')
}

/** Photos and screenshots chosen from the library, kept for `request`. */
export let photos = async (request: string): Promise<Carried[]> => {
  let got = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: 10,
    quality: 1,
  })
  return got.canceled ? [] : Promise.all(got.assets.map(picture(request)))
}

/** A photo taken now, kept for `request`. */
export let camera = async (request: string): Promise<Carried[]> => {
  let { granted } = await ImagePicker.requestCameraPermissionsAsync()
  if (!granted) {
    throw new Error('Allow the camera in Settings to take a photo.')
  }
  let got = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'] })
  return got.canceled ? [] : Promise.all(got.assets.map(picture(request)))
}

/** Files chosen in Files (a PDF, a document, anything), kept for
 * `request`. */
export let documents = async (request: string): Promise<Carried[]> => {
  let got = await File.pickFileAsync({ multipleFiles: true })
  if (got.canceled) return []
  return Promise.all(
    got.result.map((f) =>
      keep(request, f, f.name, f.type || 'application/octet-stream')
    ),
  )
}

/** The files kept for `request`, gone once its message is taken or taken
 * back. */
export let release = (request: string) => {
  let at = waiting(request)
  if (at.exists) at.delete()
}

/** Open the file at `url` (a line's link to it): fetched with the person's
 * session into the app's cache, then shown in iOS's viewer, or its share
 * sheet where the viewer cannot show it. */
export let open = async (url: string) => {
  let at = new Directory(Paths.cache, 'opened')
  if (!at.exists) at.create({ intermediates: true })
  let got = await File.downloadFileAsync(url, at, { idempotent: true })
  if (await got.canPreview().catch(() => false)) return await got.preview()
  await Sharing.shareAsync(got.uri)
}
