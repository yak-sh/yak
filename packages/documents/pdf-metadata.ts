// A PDF's info dictionary: read from its bytes here, or asked of a host's
// rasterizer, for the file's `metadata` (./file-metadata.ts).
export type PdfMetadata = {
  author?: string
  created_at?: string
  modified_at?: string
}

/** Read the PDF info dictionary. Invalid and encrypted PDFs remain uploads. */
export let pdfMetadata = async (data: Uint8Array): Promise<PdfMetadata> => {
  let { PDFDocument } = await import('pdf-lib')
  let doc: Awaited<ReturnType<typeof PDFDocument.load>>
  try {
    doc = await PDFDocument.load(data, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    })
  } catch {
    return {}
  }
  let field = (get: () => string | undefined) => {
    try {
      return get()
    } catch {
      // A bad info entry leaves the remaining entries readable.
    }
  }
  return {
    author: field(() =>
      doc.getAuthor()?.replaceAll('\0', '').trim().slice(0, 800) || undefined
    ),
    created_at: field(() => doc.getCreationDate()?.toISOString()),
    modified_at: field(() => doc.getModificationDate()?.toISOString()),
  }
}

/** A PDF's author and dates, read by the rasterizer, outside the process that
 * owns the graph. */
export let rasterMetadata =
  (raster: { fetch(request: Request): Promise<Response> }) =>
  async (body: ReadableStream<Uint8Array>): Promise<PdfMetadata> => {
    let res = await raster.fetch(
      new Request('https://raster/pdf-metadata', { method: 'POST', body }),
    )
    if (!res.ok) throw new Error('PDF metadata failed: ' + await res.text())
    return await res.json()
  }
