# @yaks/research

The vocabulary for historical and genealogical research: people and kinship,
documents and photos, places, events, topics and the citations behind each
claim. Two apps use it, Ancestry (family genealogy and its evidence) and History
(topics, people, places, sources, uploads, notes and a work queue), each with
its own store.

## Terms

- An **assertion** is a claim the research makes, such as a kinship, a fact or a
  person's residence. It is its own entity, so it can be cited and disputed.
- A **citation** is `research_citation{subject, record, locator, stance, note}`:
  what one source says for or against an assertion.
- A **place** is
  `research_place{longitude, latitude, precision, recorded_as,
  parent}`, its
  name and context in [@yaks/doc](../doc/README.md)'s `doc{title, body}`.

## Using the vocabulary

`@yaks/research/vocab` exports `researchDoc` and `docs`.
`@yaks/research/manifest` exports `manifest(tools?)`, the same declarations as
an app's own `vocab.json`; `manifest(false)` marks it `tools: false` and
`local: true`.

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { manifest } from '@yaks/research/manifest'
import { docs } from '@yaks/research/vocab'
import { equal, ok } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([docDoc, ...docs])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  {
    entity: { eid: 'town' },
    doc: { title: 'Ely' },
    research_place: { precision: 'Town', recorded_as: ['Elie'] },
  },
  {
    entity: { eid: 'fair' },
    doc: { title: 'Autumn fair' },
    history_event: { place: 'town', from: '1850', to: '1852' },
  },
  { entity: { eid: 'register' }, doc: { title: 'Parish register' } },
  {
    entity: { eid: 'cite' },
    research_citation: {
      subject: 'fair',
      record: 'register',
      locator: 'p. 4',
      stance: 'supports',
    },
  },
])
equal((await g.read('.research_citation.subject=fair')).length, 1)

ok(!JSON.stringify(manifest()).includes('"$id"'))
equal(manifest(false).tools, false)
```

## The apps

Install the private `history-research` publication with `app_install`. Each copy
includes the interface, vocabulary and research tools and starts with an empty
archive of its own. Use `app_update` to pick up a later publication while
keeping local records.

Use the app's slug when querying or writing through the connector. Give
collaborators access to the app they will use. Keep research data and source
files in the store and uploads because installations take the published files.

When profiles in both apps are confirmed to represent the same person, add
`research_person_link{url}` to each profile with the other profile's direct
address. The app at that address checks access when the link is opened.

## Family and History maps

Ancestry’s Map shows births, marriages, homes and burials. Its Tree and Map
views share their search, person details, year and canvas controls. History uses
`@yaks/maps/MapExplorer` for historical events, organizations and topic sites.
Each map reads its own store. A place uses
`research_place{longitude, latitude, precision, recorded_as, parent}` with
`doc{title, body}`. Preserve recorded place text. Use `recorded_as` for exact
spellings that the evidence identifies with this place. The map lists records
awaiting a location, including ambiguous spellings.

Use `history_event{place, from, to}` for an event with a place. Use
`research_place_record{place, subject, from, to}` to record a residence, a
building's period of use, or another sourced appearance at a place. Attach
`research_citation{subject, record, locator, stance, note}` to the claim. The
year slider shows dates and inclusive ranges. An unknown date stays in All
years. Use `present` as the end of an ongoing period supported by evidence.

Keep a historical scan as an upload on a
`genealogy_document{file, date, source}` row. Add `historical_map{corners}` to
the same row using the coordinates of the image's four corners, clockwise from
top left, with longitude first.

In History Research, open **Archive → Documents** to upload the scan and enter
its corners in the document form.

Link a place or a research place record to a History topic with
`history_topic_subject{topic, subject}`. Link the assertion itself for a
person's historical role, such as a law practice. Family assertions for the same
person can appear separately on the Family map.

A historical scan in Ancestry linked to a person through
`document_subject{document, subject, role, note}` appears on the Family map.
History offers its own scans linked to a topic and scans without person links.
