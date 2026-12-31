---
name: components
description: "Components and vocab.json (yaks.app). Every built-in component an app already has (doc, task, filed, comment, alias, attachment, created and the rest), property by property, and vocab.json for declaring an app's own components: the property types, schema refusals, who may write a component and how often (floor, pace), rows kept to members (readers), a component kept from readers below a level (shown), kinds and what a whole one carries (kinds), private per-person rows (personal), full-text search on a property, what a later deploy may change, the reserved component names, when to use a property instead of doc.body, and edges."
---

# Components and vocab.json

Every app's store has the same built-in vocabulary, and every app can add
components of its own. This page lists that vocabulary property by property,
with what each property holds and when to use it, then covers `vocab.json`, what
a later deploy may and may not change, the reserved names, and how to choose
between a declared property and text in `doc.body`.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [What a component is](what-a-component-is.md)
- [Platform components](platform-components.md)
- [Platform components (part 2)](platform-components-part-2.md)
- [Property types](property-types.md)
- [Schema refusals and graph_schema](schema-refusals-and-graphschema.md)
- [Reading an unset property](reading-an-unset-property.md)
- [Declaring components in vocab.json](declaring-components-in-vocabjson.md):
  Indexes: finding rows by a property; Descriptions are the app's documentation
- [Declaring components in vocab.json (part 2)](declaring-components-in-vocabjson-part-2.md)
- [Kinds: what a whole one carries](kinds-what-a-whole-one-carries.md)
- [Private per-person rows: personal](private-per-person-rows-personal.md)
- [Editing rows without building an interface](editing-rows-without-building-an-interface.md)
- [Changing the vocabulary across deploys](changing-the-vocabulary-across-deploys.md)
- [Reserved component names](reserved-component-names.md)
- [Choosing between a property and doc.body](choosing-between-a-property-and-docbody.md)
- [When to split a component](when-to-split-a-component.md)
- [Edges: relations between entities](edges-relations-between-entities.md)
