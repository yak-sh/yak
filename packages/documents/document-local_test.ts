// What the box reads of an upload with no model (./document-local.ts).
import { equal, test, throws } from '@yaks/testing'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { local } from './document-local.ts'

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

test('what needs more than this machine reads is refused', async () => {
  let word = await file('a.docx', '', 'PK')
  await throws(() => word.markdown(), 'reads text, web pages and PDFs')
  let blank = await file('a.pdf', 'application/pdf', await pdf(''))
  await throws(() => blank.pdf(), 'holds no text')
})
