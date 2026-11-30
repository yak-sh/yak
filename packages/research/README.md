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
