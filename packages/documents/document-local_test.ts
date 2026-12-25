// What the box reads of an upload with no model (./document-local.ts).
import { utils, write } from '@e965/xlsx'
import payload from '@e965/xlsx/dist/xlsx.zahl'
import { equal, match, test, throws } from '@yaks/testing'
import { strToU8, zipSync } from 'fflate'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { pageText } from './document-index.ts'
import { local, seeing } from './document-local.ts'

let file = (name: string, mime: string, text: string | Uint8Array) =>
  local({
    name,
    mime,
    body: () => Promise.resolve(new Blob([text as BlobPart]).stream()),
  })

let pdf = async (...pages: string[]) => {
  let doc = await PDFDocument.create()
  let font = await doc.embedFont(StandardFonts.Helvetica)
  for (let text of pages) doc.addPage().drawText(text, { font })
  return doc.save()
}

test('a web page, a CSV and a text file are read as their words', async () => {
  let html = '<head><title>T</title></head><p>Hi <b>there</b></p><p>Bye</p>'
  equal(
    await (await file('a.html', 'text/html', html)).markdown(),
    'Hi there\n\nBye',
  )
  equal(await (await file('a.csv', '', 'a,b\n1,2')).markdown(), 'a,b\n1,2')
  equal(await (await file('a.txt', 'text/plain', 'soup')).markdown(), 'soup')
})

test('a PDF’s own text is read page by page', async () => {
  let source = await file('a.pdf', 'application/pdf', await pdf('Soup', 'Cake'))
  equal((await source.pdf()).pages, 2)
  equal((await source.pdf(2)).text, 'Cake')
})

let zip = (name: string, xml: string) => zipSync({ [name]: strToU8(xml) })
let words = async (name: string, bytes: Uint8Array) =>
  (await file(name, '', bytes)).markdown()

test('a Word document is read by paragraph and table row', async () => {
  let docx = zip(
    'word/document.xml',
    '<w:document xmlns:w="w"><w:body>' +
      '<w:p><w:pPr><w:tabs><w:tab/></w:tabs></w:pPr>' +
      '<w:r><w:t>Lease </w:t></w:r><w:r><w:t>terms</w:t></w:r>' +
      '<w:r><w:delText>old</w:delText></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Rent</w:t></w:r></w:p></w:tc>' +
      '<w:tc><w:p><w:r><w:t>900</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '</w:body></w:document>',
  )
  equal(await words('a.docx', docx), 'Lease terms\nRent\t900')
})

test('an OpenDocument text is read by paragraph', async () => {
  let odt = zip(
    'content.xml',
    '<office:document-content xmlns:office="o" xmlns:text="t">' +
      '<office:body><office:text><text:h>Soup</text:h>' +
      '<text:p>two<text:s text:c="2"/><text:span>pots</text:span></text:p>' +
      '</office:text></office:body></office:document-content>',
  )
  equal(await words('a.odt', odt), 'Soup\ntwo  pots')
})

for (let type of ['xlsx', 'xlsm', 'xlsb', 'xls', 'ods', 'numbers'] as const) {
  let book = utils.book_new()
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([['Item', 'Cost'], [], ['Soup', 4]]),
    'Menu',
  )
  let bytes = new Uint8Array(
    write(book, { type: 'array', bookType: type, numbers: payload }),
  )
  test(`an .${type} spreadsheet is read sheet by sheet`, async () => {
    let text = await words('a.' + type, bytes)
    // Numbers keeps a table's blank cells and its own name for it.
    match(text, /## Menu[^]*Item\tCost\nSoup\t4/)
  })
}

test('what needs more than this machine reads is refused', async () => {
  let old = await file('a.doc', '', 'words')
  await throws(() => old.markdown(), 'no reader for a.doc')
  let broken = await file('a.docx', '', 'PK')
  await throws(() => broken.markdown(), 'a.docx could not be read')
  let blank = await file('a.pdf', 'application/pdf', await pdf(''))
  await throws(() => blank.pdf(), 'holds no text')
})

// A vision model that numbers what it is asked about.
let looking = () => {
  let asked: string[] = []
  let read = seeing((input) => {
    let { messages } = input as {
      messages: { content: { image_url?: { url: string } }[] }[]
    }
    asked.push(messages[0].content[1].image_url!.url.split(';')[0])
    return Promise.resolve({ response: `part ${asked.length}` })
  })
  return { asked, read }
}

// One page with no text of its own: a line drawn near its top and its foot.
let scan = await (async () => {
  let doc = await PDFDocument.create()
  let page = doc.addPage([100, 100])
  for (let y of [8, 90]) page.drawRectangle({ x: 10, y, width: 80, height: 2 })
  return doc.save()
})()

test('a scanned page is read in quarters, the blank ones unasked', async () => {
  let { asked, read } = looking()
  let source = await read({
    name: 'a.pdf',
    mime: 'application/pdf',
    body: scan.slice().buffer,
  })
  equal(
    await pageText(source, await source.pdf(1)),
    'part 1\n\npart 2',
  )
  equal(asked.length, 2)
})

test('a picture is read by the type its bytes are', async () => {
  let { asked, read } = looking()
  let png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
  let source = await read({
    name: 'a.jpg',
    mime: 'image/jpeg',
    body: png.buffer,
  })
  equal(await source.markdown(), 'part 1')
  equal(asked, ['data:image/png'])
})
