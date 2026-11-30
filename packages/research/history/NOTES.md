Keep research private to the space. The Work queue is the shared native queue.
Check for a matching task before starting. Record attempts, including negative
findings, and cite specific source pages or entries. Keep originals as uploads
in the store that holds the research. Link the existing person, place or source
when there is one.

The app uses its own store unless the space owner attaches another store with
the RESEARCH binding. For connector reads and writes, target that backing app by
its slug when attached and History otherwise. A new install starts empty.

When a source places a person, building or event somewhere, add or reuse a Place
in the research store. Keep the original wording on the record. Use
research_place{longitude, latitude, precision, recorded_as, parent} for the
point, its precision, alternative spellings known to name that place, and the
surrounding place. Leave coordinates blank until the evidence supports them. Set
an event's existing place reference when there is one, or add
research_place_record{place, subject, from, to} for each dated location. Attach
research_citation{subject, record, locator, stance, note} to the assertion or
event. Use only a date or range supported by the source.

Link a site or a place assertion to its History topic with
history_topic_subject{topic, subject}. A person linked to a topic can have a
historical assertion there and family events on the Family map. Place a
historical scan by entering historical_map{corners} in its Document form. Link
it to a topic to include it even if it is also a family source.
