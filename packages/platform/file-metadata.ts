// Read selected embedded fields without decoding pixels or changing the file.
import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom'
import ExifReader, { type ExpandedTags } from 'exifreader'

let xml = new DOMParser({ onError: onErrorStopParsing })
let domParser = {
  parseFromString: (source: string) =>
    xml.parseFromString(
      source.length <= 256 * 1024 && !/<!DOCTYPE/i.test(source)
        ? source
        : '<metadata/>',
      'application/xml',
    ),
}

let text = (value: unknown, limit = 800) => {
  if (typeof value != 'string') return undefined
  return value.replaceAll('\0', '').trim().slice(0, limit) || undefined
}

let tags = (tag: unknown): string[] => {
  if (Array.isArray(tag)) return tag.flatMap(tags)
  if (!tag || typeof tag != 'object') return []
  let { description, value } = tag as { description?: string; value?: unknown }
  if (Array.isArray(value) && value.some((v) => typeof v == 'object')) {
    return value.flatMap(tags)
  }
  let found = text(description)
  return found ? [found] : []
}

let peopleIn = (tag: unknown, depth = 0): string[] => {
  if (depth > 12 || !tag || typeof tag != 'object') return []
  if (Array.isArray(tag)) {
    return tag.flatMap((part) => peopleIn(part, depth + 1))
  }
  return Object.entries(tag).flatMap(([key, value]) =>
    ['Name', 'PersonDisplayName'].includes(key)
      ? tags(value)
      : peopleIn(value, depth + 1)
  )
}

let list = (items: string[]) =>
  items.length
    ? [...new Set(items.map((item) => item.slice(0, 200)))].slice(0, 64)
    : undefined

let date = (value: string | undefined, offset?: string) => {
  let iso = value?.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T')
  if (
    !iso ||
    !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(
      iso,
    )
  ) return
  if (iso.length == 19 && offset && /^[+-]\d\d:\d\d$/.test(offset)) {
    iso += offset
  }
  return Number.isFinite(Date.parse(iso)) ? iso : undefined
}

let number = (value: number | undefined, min: number, max: number) =>
  value != null && value >= min && value <= max ? value : undefined

let photo = ({ exif, iptc, xmp, gps }: ExpandedTags) => {
  let latitude = number(gps?.Latitude, -90, 90)
  let longitude = number(gps?.Longitude, -180, 180)
  return {
    taken_at: date(
      tags(exif?.DateTimeOriginal)[0],
      tags(exif?.OffsetTimeOriginal)[0],
    ) ??
      date(tags(xmp?.DateTimeOriginal)[0] ?? tags(xmp?.DateCreated)[0]),
    camera_make: text(tags(exif?.Make)[0] ?? tags(xmp?.Make)[0], 200),
    camera_model: text(tags(exif?.Model)[0] ?? tags(xmp?.Model)[0], 200),
    orientation: number(
      exif?.Orientation?.value ?? Number(tags(xmp?.Orientation)[0]),
      1,
      8,
    ),
    latitude,
    longitude,
    altitude:
      latitude != null && longitude != null && Number.isFinite(gps?.Altitude)
        ? gps?.Altitude
        : undefined,
    caption: tags(xmp?.description)[0] ?? tags(iptc?.['Caption/Abstract'])[0] ??
      tags(exif?.ImageDescription)[0],
    keywords: list([...tags(iptc?.Keywords), ...tags(xmp?.subject)]),
    people: list([
      ...tags(xmp?.PersonInImage),
      ...peopleIn(xmp?.Regions),
      ...peopleIn(xmp?.RegionInfo),
    ]),
  }
}

let pdf = async (data: Uint8Array) => {
  let { PDFDocument } = await import('pdf-lib')
  let doc: Awaited<ReturnType<typeof PDFDocument.load>>
  try {
    doc = await PDFDocument.load(data, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    })
  } catch {
    // Invalid and encrypted PDFs are accepted uploads. The parser has no
    // document info to return for either.
    return {}
  }
  let field = <T>(get: () => T) => {
    try {
      return get()
    } catch {
      // One invalid info entry need not hide the remaining entries.
    }
  }
  return {
    author: text(field(() => doc.getAuthor())),
    created_at: field(() => doc.getCreationDate()?.toISOString()),
    modified_at: field(() => doc.getModificationDate()?.toISOString()),
  }
}

let begins = (data: Uint8Array, signature: string, from = 0) =>
  [...signature].every((char, i) => data[from + i] == char.charCodeAt(0))

let jpeg = (data: Uint8Array) => begins(data, '\xff\xd8\xff')
let imageBrands = new Set([
  'avif',
  'avis',
  'heic',
  'heix',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
])
let image = (data: Uint8Array) =>
  begins(data, '\x89PNG\r\n\x1a\n') ||
  begins(data, 'GIF87a') || begins(data, 'GIF89a') ||
  begins(data, 'II*\0') || begins(data, 'MM\0*') ||
  begins(data, 'RIFF') && begins(data, 'WEBP', 8) ||
  begins(data, 'ftyp', 4) &&
    imageBrands.has(String.fromCharCode(...data.subarray(8, 12)))

// A JPEG's embedded tags precede its first scan. Other formats can place
// them after the pixels, so give those parsers the whole bounded file.
let HEAD = 256 * 1024
let MAX = 16 * 1024 * 1024

export let fileMetadata = async (
  size: number,
  read: (to: number) => Promise<Uint8Array>,
) => {
  let head = await read(Math.min(size, HEAD))
  if (begins(head, '%PDF-')) {
    if (size > MAX) return {}
    return pdf(size > HEAD ? await read(size) : head)
  }
  if (!jpeg(head) && (!image(head) || size > MAX)) return {}
  let data = !jpeg(head) && size > HEAD ? await read(size) : head
  try {
    return photo(
      await ExifReader.load(data, {
        expanded: true,
        async: true,
        domParser,
        decompress: { maxDecompressedSize: HEAD },
        includeTags: {
          exif: [
            'DateTimeOriginal',
            'OffsetTimeOriginal',
            'Make',
            'Model',
            'Orientation',
            'ImageDescription',
            'GPSLatitude',
            'GPSLatitudeRef',
            'GPSLongitude',
            'GPSLongitudeRef',
            'GPSAltitude',
            'GPSAltitudeRef',
          ],
          iptc: ['Caption/Abstract', 'Keywords'],
          xmp: true,
          gps: true,
        },
      }),
    )
  } catch (error) {
    if (
      error instanceof ExifReader.errors.MetadataMissingError ||
      error instanceof ExifReader.errors.UnsupportedFormatError ||
      error instanceof RangeError
    ) return {}
    throw error
  }
}
