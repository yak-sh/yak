Keep research private to the space. The Work queue uses the native workflow.
Check for a matching task before starting. Record attempts, including negative
findings, and cite specific source pages or entries. Keep originals as uploads
in the store that holds the research. Link the existing person, place or source
when there is one.

Target this app by its slug for connector reads and writes. A new install starts
with its own empty store. If a person also has a confirmed family profile in
Ancestry, use research_person_link{url} on each profile to link to the other.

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
history_topic_subject{topic, subject}. Place a historical scan by entering
historical_map{corners} in its Document form. Link it to a topic to include it
on the History map.
