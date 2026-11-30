import { MapExplorer } from '@yaks/maps/MapExplorer'
import { Notice } from '@yaks/ui/parts'
import { h } from 'preact'
import { overlaySource, PlaceDetails, useRead } from './evidence.js'

export let ArchiveMap = ({ app, files, href, read }) => {
  let { value, error } = useRead(() => read(app, files), [app, files, read])
  if (error) return h(Notice, { mod: 'negative', role: 'alert' }, error)
  if (!value) return h('p', { role: 'status' }, 'Opening the map…')
  let { people, ...map } = value
  return h(MapExplorer, {
    ...map,
    fill: true,
    details: (group) => h(PlaceDetails, { app, group, people, href, files }),
    source: overlaySource(href),
  })
}
