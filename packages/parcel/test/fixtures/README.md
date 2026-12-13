# Fixtures

- `recorded-*.json` were recorded from Parcel's API on 2026-12-13 with a real Premium key, then scrubbed:
  descriptions, tracking numbers and event text are fakes; everything else is verbatim.
- `deliveries-active.json` is **synthetic**: the recording had one delivery with one event, so this file
  covers what it couldn't (several events, expected dates, a delivery window, unknown fields). Its date
  strings follow the recorded format (`2026-12-11 16:05`).

Not recorded yet: a rate-limit answer (needs a throwaway key), a lapsed-Premium answer, and a delivery
with `date_expected` set. See `docs/parcel-api-notes.md`.
