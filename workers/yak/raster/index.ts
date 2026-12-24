// Each renderer's WebAssembly is uploaded as a compiled module and started
// on its first request. Deno has no such import, so this runtime entry is
// excluded from its check; @yaks/platform/raster-draw and raster-pdf take the renderers in process.
import { initWasm } from '@resvg/resvg-wasm'
import wasm from '@resvg/resvg-wasm/index_bg.wasm'
import { draw } from '@yaks/platform/raster-draw'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import pdfWasm from '@hyzyla/pdfium/pdfium.wasm'
import { pdf, split } from '@yaks/documents/raster-pdf'
import { pdfMetadata } from '@yaks/documents/pdf-metadata'

let ready: Promise<void> | undefined
let pdfReady: Promise<PDFiumLibrary> | undefined
let library = () =>
  pdfReady ??= PDFiumLibrary.init({
    instantiateWasm: (imports, success) => {
      let instance = new WebAssembly.Instance(pdfWasm, imports)
      success(instance, pdfWasm)
      return instance.exports
    },
  })

export default {
  fetch: async (req: Request): Promise<Response> => {
    let path = new URL(req.url).pathname
    if (path == '/pdf') return pdf(req, await library())
    if (path == '/pdf/split') return split(req)
    if (path == '/pdf-metadata' && req.method == 'POST') {
      return Response.json(
        await pdfMetadata(new Uint8Array(await req.arrayBuffer())),
      )
    }
    await (ready ??= initWasm(wasm))
    return draw(req)
  },
}
