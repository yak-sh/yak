/** Descriptions a renderer places on its own elements. @module */

/** Describe a region, control or item. Only supply data the renderer shows. */
export let onScreen = (
  ref: string,
  { label, purpose, eid, data }: {
    label?: string
    purpose?: string
    eid?: string
    data?: unknown
  } = {},
): Record<string, string> => ({
  'data-screen': ref,
  ...label && { 'data-screen-label': label },
  ...purpose && { 'data-screen-purpose': purpose },
  ...eid && { 'data-eid': eid },
  ...data !== undefined && { 'data-screen-data': JSON.stringify(data) },
})
