# A stand-in is a record that stamps the cover onto the absent housemate's turns

- Status: accepted
- Date: 2026-12-04
- Related: [design](../superpowers/specs/2026-12-04-stand-in-housemate-design.md), [PR #81](https://github.com/bshakr/rota/pull/81), [BLO-2631](https://linear.app/bloombase/issue/BLO-2631/stand-ins-a-temporary-housemate-takes-over-an-absent-housemates-turns), [screenshots](https://claude.ai/artifact/HYL8A33Y3cJFEgGeMQANxR)

## Context

A housemate leaves for a few weeks and a temporary person does their turns. Nobody knows the last
day. The only existing tool was a one-off cover on a single shift (`shifts.covering_member_id`).
Adding the temporary person as a normal member would reshuffle every rota twice. Shifts are real
rows for about 90 days ahead, and about a dozen readers, some in raw SQL, resolve who is
responsible from the cover column.

## Decision

A `stand_ins` row records "this member stands in for that member from a date", open until an
admin ends it. Whenever shifts are generated or regenerated, the absent member's future shifts get
the stand-in written into the existing cover column, and `shifts.stand_in_id` marks that cover as
derived. Ending clears the stamps on shifts strictly after the house's today. The absent member's
rota positions are never touched.

## Consequences

- Reminders, the member page, the house feed and the operator reports work unchanged, because they
  already read the cover column.
- A stamp is derived, so a roster change deletes and rebuilds it. A one-off cover is an agreement
  and is still preserved. `stand_in_id` is how the two are told apart.
- Stamping is a new writer of the cover column. It follows the existing lock rule (rota row before
  shift rows, rotas ascending), so `ShiftGenerator` now takes the rota lock. Start, end and member
  removal first take a per-house advisory lock, so two starts in a house with no rotas cannot race.
- Starting sends one `stand_in_welcome` text. Stamping sends nothing, so cover counts keep meaning
  agreements between housemates.
- Reminders already sent to one person before a start or an end are not sent again to the other.

## Alternatives considered

- **Resolve the stand-in when reading, store nothing on shifts.** Lost because every reader of the
  cover column would need the rule, and past shifts would lose their record of who did them.
- **Swap the temporary person into the absent member's rota positions, swap back later.** Lost
  because nothing records whose slot it is, and ending depends on the admin reversing it by hand in
  every rota.
- **An end date on the stand-in.** Lost because the last day is not known and may move.
