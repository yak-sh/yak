# Research

Ancestry and History use the same vocabulary for people, places, genealogy and
sources. `@yaks/research/manifest` produces the app declaration so both releases
take their definitions from one place. Release that declaration in the archive
that will hold the records. The attached History view uses the archive's store
for research records and workflow.

Install the private `history-research` publication with `app_install`. Each copy
includes the interface, vocabulary and research tools and starts with an empty
archive of its own. Use `app_update` to pick up a later publication while
keeping local records.

In a space that already has an Ancestry archive, attach History to it with
`store_attach` and binding `RESEARCH` before entering records. Give
collaborators access to the archive they will use. Work with its app slug when
querying or writing through the connector. Store attachments are set per
installation, and memberships, research records, uploads and face data stay in
the source space. Keep seeds and archive files out of the release because
installations take the published files.

Keep originals in the archive's uploads and cite their source records. Legacy
Ancestry originals stay at their private archive paths.

## Family and History maps

The Family map shows births, marriages, homes, burials and other family events.
The History map shows historical events, organizations and topic sites. Both
read the research archive and use `@yaks/maps/MapExplorer`. A place uses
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

A historical scan linked to a person through
`document_subject{document, subject, role, note}` appears on the Family map.
History offers scans linked to a topic and scans without person links. A scan
with both links is available in both apps.
