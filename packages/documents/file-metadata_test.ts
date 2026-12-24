import { equal, test } from '@yaks/testing'
import { PDFDocument } from 'pdf-lib'
import { fileMetadata } from './file-metadata.ts'

let scan = async (data: Uint8Array) =>
  Object.fromEntries(
    Object.entries(
      await fileMetadata(data.length, (to) =>
        Promise.resolve(data.subarray(0, to))),
    ).filter(([, value]) =>
      value !== undefined
    ),
  )

let utf8 = new TextEncoder()
let segment = (marker: number, data: Uint8Array) => {
  let length = data.length + 2
  return [0xff, marker, length >> 8, length & 255, ...data]
}

test('reads XMP captions, keywords and explicit people and region tags', async () => {
  let xmp = utf8.encode(
    'http://ns.adobe.com/xap/1.0/\0' +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
      'xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" ' +
      'xmlns:mwg-rs="http://www.metadataworkinggroup.com/schemas/regions/">' +
      '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">Nora, left</rdf:li></rdf:Alt></dc:description>' +
      '<dc:subject><rdf:Bag><rdf:li>picnic</rdf:li><rdf:li>archive</rdf:li></rdf:Bag></dc:subject>' +
      '<Iptc4xmpExt:PersonInImage><rdf:Bag><rdf:li>Nora Park</rdf:li></rdf:Bag></Iptc4xmpExt:PersonInImage>' +
      '<mwg-rs:Regions rdf:parseType="Resource"><mwg-rs:RegionList><rdf:Bag>' +
      '<rdf:li rdf:parseType="Resource"><mwg-rs:Name>Ellis Park</mwg-rs:Name></rdf:li>' +
      '</rdf:Bag></mwg-rs:RegionList></mwg-rs:Regions></rdf:Description></rdf:RDF></x:xmpmeta>',
  )
  let data = Uint8Array.of(0xff, 0xd8, ...segment(0xe1, xmp), 0xff, 0xd9)
  equal(await scan(data), {
    caption: 'Nora, left',
    keywords: ['picnic', 'archive'],
    people: ['Nora Park', 'Ellis Park'],
  })
})

test('reads PDF info and leaves missing dates absent', async () => {
  let pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.setAuthor('Nora Park')
  pdf.setCreationDate(new Date('2025-03-01T09:15:00Z'))
  pdf.setModificationDate(new Date('2025-08-06T20:00:00Z'))
  equal(await scan(await pdf.save()), {
    author: 'Nora Park',
    created_at: '2025-03-01T09:15:00.000Z',
    modified_at: '2025-08-06T20:00:00.000Z',
  })
  equal(
    await scan(
      await (await PDFDocument.create({
        updateMetadata: false,
      })).save(),
    ),
    {},
  )
})

test('reads IPTC captions and repeated keywords', async () => {
  let dataset = (tag: number, text: string) => [
    0x1c,
    2,
    tag,
    0,
    text.length,
    ...utf8.encode(text),
  ]
  let data = [
    ...dataset(120, 'Garden picnic'),
    ...dataset(25, 'family'),
    ...dataset(25, 'summer'),
  ]
  let app13 = Uint8Array.of(
    ...utf8.encode('Photoshop 3.0\0' + '8BIM'),
    4,
    4,
    0,
    0,
    0,
    0,
    0,
    data.length,
    ...data,
    ...data.length % 2 ? [0] : [],
  )
  equal(
    await scan(Uint8Array.of(0xff, 0xd8, ...segment(0xed, app13), 0xff, 0xd9)),
    { caption: 'Garden picnic', keywords: ['family', 'summer'] },
  )
})
