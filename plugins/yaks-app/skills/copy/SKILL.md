---
name: copy
description: "Copy and On-Page Editing (yaks.app). An app's default copy kept in copy.json and translations in copy.<lang>.json, a key per snippet: nested objects and dotted keys, plain-text values, and named slots (%{name}) for a link or a bold word inside a sentence, and lists whose items can be added, removed and moved. Marking an element with data-copy, data-copy-list for a list, data-copy-<attr> for alt, placeholder, title, aria-label or a meta tag's content, and data-copy-slot; the platform fills each marked element as it serves the page, in previews too, and a key the file lacks leaves the element's own content. Text a script draws, read from the page’s language and marked the same way. Editing copy on the page: the pencil a member who writes the app sees, drafts kept as they type, and discarding them. Moving an existing app's text into copy.json when its owner asks."
---

# Copy and On-Page Editing

The map is at <https://yaks.app/docs.md>. This page covers an app's copy: the
file it is kept in, how a page names the snippets it shows, text a script draws,
and editing the copy on the page itself.

An app's **copy** is the words its pages show: headings, paragraphs, button
labels, placeholders, the page's title and description. Write a new app's copy
in `copy.json` rather than in its HTML and scripts. The person who owns the app
can then change any word where they see it, on the page, without asking you, and
a change of words never touches the markup.

Name the thing in UI copy. As Jeff put it, “try not to use pronouns in UI;
they're ambiguous”. A role field can say “Role”. An access option can say “All
of %{space}”. A refusal can name the affected app, space or record. Read labels
and messages on their own to check that the subject is clear.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [copy.json](copyjson.md)
- [Marking elements](marking-elements.md)
- [Shared page parts](shared-page-parts.md)
- [Slots](slots.md)
- [Lists](lists.md)
- [Translations](translations.md)
- [Text a script draws](text-a-script-draws.md)
- [Editing on the page](editing-on-the-page.md)
- [Moving an existing app's copy](moving-an-existing-apps-copy.md)
