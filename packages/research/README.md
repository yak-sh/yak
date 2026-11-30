# Research

Ancestry and History each have their own store. Ancestry keeps family genealogy
and its evidence. History keeps its own topics, people, places, sources,
uploads, notes and work queue. Both releases use the declarations from
`@yaks/research/manifest`.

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
