## Photos of other people, and of children

An app that keeps photos of other people (guests at an event, a class, a team)
keeps them for those people as much as for its owner, and photos of children
most of all. Build these in from the first release, not on request:

- **Private by default.** Make the app `private`, or show an album only to the
  people its owner chose (Upload and read permissions, above). Never make an
  album of children public, listed or searchable by default. Its owner may make
  one public, as their own choice.
- **No face recognition on children.** Recognition stays off unless the space
  owner turns it on and accepts its terms ([Photo Import](../photos/SKILL.md),
  "Recognition and consent"). Do not offer to turn it on for an app of
  children's photos, and do not name or tag children where strangers can read
  it.
- **The location leaves with the original.** An original keeps its camera's GPS
  position, and the app's readers can read it (Embedded file metadata, above).
  Where strangers can view photos, downscale in the page before upload, which
  draws the picture again without its metadata (Size and type limits, below), or
  show only `?width=` sizes and never offer the original for download.
- **A way to report a photo and have it removed.** Each photo has a "Report"
  action anyone who can see it can use. It writes a row saying which photo and
  why, hides that photo from everyone but the owner at once, and tells the owner
  ([Scheduling](../wakes/SKILL.md), "An app telling the Operator", or
  [Mail](../mail/SKILL.md)). The owner then removes it for good with `erase`
  (Erasing an upload, above), photo row and upload together, or puts it back.
- **Terms and privacy text is a draft for the owner.** Write what the app does,
  in plain words: who can see the photos, how long they are kept, how to report
  one, and when they are erased (Saying what the app does, above). Show it to
  the owner as a draft to read and change before the app opens to guests.
- **No claim of legal compliance.** Never write that the app "complies with" or
  "is compliant with" a law (COPPA, GDPR or any other), or that it meets an age
  requirement. Whether it does is a legal question about the owner's business
  that the app cannot answer. Tell the owner which questions to take to a lawyer
  instead, such as whether the app collects personal information from children
  under 13.

Nothing that exposes a child to harm is built at all, whatever it would earn: no
public gallery of children with their names, schools or whereabouts.
