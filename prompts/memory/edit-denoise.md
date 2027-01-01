## Scope Rules: Inbox Denoise Rules (`denoise`)
- Allowed writable path ONLY: `user/denoise.md`.
- Keep total length concise (ideally within 2,000 characters, which is the Inbox triage injection budget).
- Strict two-section protection (`<!-- dokod:dream-observed -->`):
  - Everything ABOVE `<!-- dokod:dream-observed -->` is the owner's explicit settings. Write all new or updated owner denoise rules ABOVE the marker.
  - Everything BELOW `<!-- dokod:dream-observed -->` is the dream-observed section. Preserve the marker line byte-for-byte and keep all non-conflicting observed entries below it intact.
  - If the owner explicitly asks to remove/correct an observed entry, or if a new owner rule directly contradicts an observed entry, remove the conflicting observed entry; if no entries remain below the marker, remove the empty marker and its section heading line.
