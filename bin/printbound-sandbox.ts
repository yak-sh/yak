// Order one PrintBound hardcover through Lulu's sandbox with the app's own
// composition, quote, delivery window and fulfillment, so a change to any of
// them is proved against Lulu rather than a fixture. Nothing prints and
// nothing is charged: the sandbox account pays with Lulu's test card.
//
//   LULU_KEY=… LULU_SECRET=… deno run -A bin/printbound-sandbox.ts \
//     <font.ttf> <public directory> <its public URL>
//
// The interior and cover are written to the public directory, which Lulu
// must be able to fetch from the URL, and the order is submitted under a
// fresh reference. It prints Lulu's quote, arrival window and job receipt.
import { compose } from '../apps/printbound/composition.ts'
import { products } from '../apps/printbound/layout.ts'
import { lulu, type Print } from '../apps/printbound/lulu.ts'
import {
  fulfill,
  type Order,
  progress,
} from '../apps/printbound/fulfillment.ts'

let [font, dir, url] = Deno.args
if (!font || !dir || !url) {
  throw new Error(
    'Usage: bin/printbound-sandbox.ts <font.ttf> <public dir> <public URL>',
  )
}
let spec = products.hardcover
let made = await compose(spec, {
  title: 'A PrintBound Sandbox Proof',
  author: 'PrintBound',
  font: 'font',
  markdown: Array.from(
    { length: 12 },
    (_, n) => `# Chapter ${n + 1}\n\nA page that proves the hardcover prints.`,
  ).join('\n\n'),
}, () => Deno.readFile(font))
let pages = (await import('pdf-lib')).PDFDocument
let count = (await pages.load(made.interior)).getPageCount()
await Deno.writeFile(`${dir}/interior.pdf`, made.interior)
await Deno.writeFile(`${dir}/cover.pdf`, made.cover)

let printer = lulu({
  key: Deno.env.get('LULU_KEY')!,
  secret: Deno.env.get('LULU_SECRET')!,
  base: 'https://api.sandbox.lulu.com',
  fetch,
})
let print: Print = {
  title: 'A PrintBound Sandbox Proof',
  contact: 'printbound@yaks.app',
  pages: count,
  package: spec.sku,
  quantity: 1,
  address: {
    name: 'PrintBound Proof',
    street1: '101 Independence Ave SE',
    city: 'Washington',
    state_code: 'DC',
    country_code: 'US',
    postcode: '20540',
    phone_number: '202-555-0142',
  },
  shipping: 'EXPRESS',
  currency: 'USD',
}
console.log('quote', await printer.quote(print))
console.log('arrival', await printer.arrival(print))

let now = () => new Date().toISOString()
let order: Order = {
  entity: { eid: crypto.randomUUID() },
  print_order: {
    quote: 'sandbox',
    person: 'sandbox',
    source: 'sandbox',
    document: 'sandbox',
    manifest: {
      revision: 'sandbox',
      interior: { blob: 'interior', hash: '', pages: count },
      cover: { blob: 'cover', hash: '', pages: 1 },
    },
    print,
  },
  print_paid: {
    checkout: 'sandbox',
    payment: 'sandbox',
    total: 0,
    currency: 'usd',
  },
}
let review = 'pending'
let ports = {
  now,
  printer,
  authorize: () => Promise.resolve(true),
  review: () => Promise.resolve({ verdict: review, decision: 'sandbox' }),
  assets: () =>
    Promise.resolve({
      interior: `${url}/interior.pdf`,
      cover: `${url}/cover.pdf`,
    }),
  refund: () => Promise.resolve(null),
  report: (error: unknown) => Promise.resolve(console.error(error)),
  orders: {
    read: () => Promise.resolve(structuredClone(order)),
    patch: (_: string, patch: object) =>
      Promise.resolve(void Object.assign(order, patch)),
    receipt: (_: string, receipt: Order['print_receipt']) =>
      Promise.resolve(!!(order.print_receipt = receipt)),
    claim: (_: string, intent: Order['print_submission']) =>
      Promise.resolve(!!(order.print_submission = intent)),
  },
} as unknown as Parameters<typeof fulfill>[0]
console.log('before review', progress(await fulfill(ports, order.entity.eid)))
review = 'approved'
let done = await fulfill(ports, order.entity.eid)
console.log('after review', progress(done), done.print_receipt)
