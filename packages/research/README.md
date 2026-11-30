# Research

Ancestry and History use the same vocabulary for people, places, genealogy and
sources. `@yaks/research/manifest` produces the app declaration so both releases
take their definitions from one place. Release that declaration in the archive
that will hold the records. The attached History view uses the archive's store
for research records and workflow.

History installs start with an empty archive. In a space that already has an
Ancestry archive, attach the History app to it with `store_attach` and binding
`RESEARCH` before entering records. Give collaborators access to the archive
they will use. Work with its app slug when querying or writing through the
connector. The binding is set per installation.

Keep originals in the archive's uploads and cite their source records. Legacy
Ancestry originals stay at their private archive paths.
