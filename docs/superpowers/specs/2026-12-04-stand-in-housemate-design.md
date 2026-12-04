# Stand-ins: a temporary housemate takes over an absent housemate's turns

- Date: 2026-12-04
- Status: design, approach chosen by Bass, details below include calls marked "my call"

## Intent

A housemate leaves for a few weeks and someone else lives in their room. The temporary person
should do the absent housemate's turns and get the texts for them. Nobody knows the last day,
and the stay may be extended, so the arrangement runs until someone ends it.

Today the only tool is a one-off cover on a single shift (`shifts.covering_member_id`), set turn
by turn. Adding the temporary person as a normal member would put them in the rota order and
reshuffle everyone's future turns, twice (once in, once out).

Example used throughout: **Raph** is away, **Sam** stands in.

## Goals

- An admin sets up "Sam stands in for Raph from a date" in one action, and ends it in one action.
- Open-ended. There is no end date to enter or to push back.
- Raph's place in every rota's order is untouched. When it ends, Raph's future turns are Raph's
  again with no reshuffle.
- It covers Raph's turns in every rota in the house.
- Sam gets a magic link and the reminder texts, like any housemate.
- Raph gets no reminders for the turns Sam is doing, and Raph's page says they are away.
- History stays honest: turns done during the stand-in record Sam as the person responsible.

## Non-goals

- An end date, or any scheduled end.
- A stand-in for only some rotas.
- Members setting it up themselves. Admin only.
- Chains (a stand-in for a stand-in).
- The house calendar and "who's home" feature. Unchanged.
- True shift trades. Still out, as in the original design.

## Anti-goals

- Any change in rota order or dates caused by starting or ending a stand-in.
- A text per stamped turn. Starting a stand-in sends Sam exactly one text.
- Stand-ins counting as covers in the operator reports. "Covers per week" stays a count of
  agreements between housemates.
- Rewriting today's turn or any past turn.

## Constraints found in the code

- `Shift#responsible_member` is `covering_member || assigned_member`. Reminders, the member page,
  the house feed and the super-admin reports all read the cover column, some in raw SQL.
- `ShiftGenerator` only inserts missing rows, takes no lock, and runs from the daily top-up job
  and from `RotaRegenerator`.
- `RotaRegenerator#roster_changed` deletes future shifts that have no cover and keeps covered
  ones. `#schedule_changed` deletes every future shift and reports the covers it dropped.
- Every writer of the cover column takes the rota row lock before any shift row, rotas in
  ascending id order (`ShiftCover`, `MemberRemoval`). Any new writer must do the same.
- "Future" means strictly after `Group#today`. Today's turn and earlier are immutable.
- ADR 0003 (accepted) plans a Go rewrite of the API. No Go code exists yet. This is built in the
  Rails API and the Next.js web app.

## Approaches

**A. A stand-in record that stamps the cover onto turns. Chosen by Bass.**
A new record holds the arrangement. Whenever turns are generated or regenerated, Raph's turns
from the start date get Sam written into the existing cover column. Ending clears the stamps on
future turns. Everything that reads covers keeps working. Cost: a new writer of the cover column,
and stamps must be told apart from one-off covers.

**B. Resolve the stand-in at read time, store nothing on turns.** Lost because about a dozen
readers of the cover column, including raw SQL, would each need the rule, and past turns would
lose their record unless stamped anyway.

**C. Swap Sam into Raph's rota positions and swap back later.** Cheapest. Lost because nothing
records that the slot is Raph's, nothing shows "away", and ending depends on the admin
remembering to reverse it in every rota.

## Design

### Data

New table `stand_ins`:

| column | notes |
|---|---|
| `group_id` | not null |
| `absent_member_id` | Raph. not null |
| `stand_in_member_id` | Sam. not null, differs from `absent_member_id` (check constraint) |
| `starts_on` | date, not null |
| `ended_on` | date, null while open |
| `created_stand_in_member` | boolean, not null. True when Sam was created by the start action, false when Sam was already a housemate |

- Partial unique index on `absent_member_id` where `ended_on IS NULL`: one open stand-in per
  absent member.
- Partial unique index on `stand_in_member_id` where `ended_on IS NULL`: Sam stands in for one
  person at a time (my call).
- Model validations: both members belong to the group; Sam is active; Raph is not currently a
  stand-in for someone; Sam is not currently away. This is the "no chains" rule.
- Sam may or may not be in a rota's order. Usually not. No constraint (my call).

New column `shifts.stand_in_id`, nullable foreign key. It marks a cover as a **stamp**: derived
from the stand-in, not an agreement between two people.

- Invariant: `stand_in_id` set means `covering_member_id` is that stand-in's `stand_in_member_id`
  and `assigned_member_id` is its `absent_member_id`.
- Check constraint: `stand_in_id IS NULL OR covering_member_id IS NOT NULL`.

Two derived facts, neither stored:

- A member is **away** when they are the absent member of an open stand-in whose `starts_on` is on
  or before the group's today. This drives only what people see: the banner and the admin label.
- A member is **absent for a turn** when they are the absent member of an open stand-in and the
  turn's `due_on >= starts_on`. Every rule and guard below uses this per-turn test, so a stand-in
  set up weeks ahead already protects the turns inside it.

### Stamping

A turn is stamped when all of these hold:

- its `assigned_member_id` is the absent member of an open stand-in
- `due_on >= starts_on`
- `due_on` is strictly after the group's today
- it has no cover

One service applies stamps for a rota (an idempotent UPDATE). `ShiftGenerator` runs it after
inserting, so every caller is covered by one call site: the daily top-up, `RotaRegenerator`, and
`Api::RotasController` (which calls it directly). `ShiftGenerator` therefore takes the rota row
lock itself; where the caller already holds it, re-locking is a no-op. Its "safe to run
concurrently without a lock" comment must be rewritten to match.

Stamping always runs holding the rota row lock, and reads open stand-ins after taking it. Ending
a stand-in takes the same rota locks before it sets `ended_on`. That ordering is what stops a
top-up racing an end from leaving stale stamps. The daily top-up therefore takes each rota's lock
briefly, which is new for it.

Stamping and unstamping send no texts.

### Regeneration

- Roster change: stamped future turns are derived, so they are deleted and rebuilt with the rest.
  Only one-off covers (cover set, `stand_in_id` null) are preserved, as today. After the rebuild,
  stamps are reapplied to wherever Raph's turns now fall.
- Schedule change: every future turn goes, as today. Stamped turns are **not** listed in the
  dropped-covers warning or outcome, because nothing is lost: stamps are reapplied after the
  rebuild.

### Starting a stand-in

Admin action on Raph. Input: Sam (a new name and phone, or an existing active housemate) and a
start date. The start date defaults to tomorrow and may not be before today.

In one transaction, with the affected rota locks taken first in ascending id order:

1. Create Sam if new.
2. Create the stand-in record.
3. Stamp Raph's eligible future turns in every rota.
4. Covers Raph had agreed to take for other people, due on or after the start date and strictly
   after today, are reverted to the person they belong to. The response names each one, in the
   same shape `MemberRemoval` uses for `dropped_covers`, and the admin UI shows them. (My call.
   The alternative is to pass them to Sam. Reverting won because Sam never agreed to them and
   passing them on would need a second kind of stamp that returns to Raph at the end.)
5. Raph's own turns that someone else already covers stay exactly as they are.
6. Record one text to Sam, sent after commit. See Texts.

Today's turn is never stamped. If Raph has a turn today, it stays Raph's, and the start dialog
says so when that is the case. The admin can still put Sam on it by hand with the existing
override, which already allows today's turn.

Reminders already sent to Raph for turns in the next few days are not sent again to Sam. Sam gets
every reminder whose send moment falls after the start action. Accepted gap (my call): re-sending
would mean deleting reminder claims, which also removes rows from the text log.

### Ending a stand-in

Admin action. Input: whether Sam also leaves the house. The default is yes when
`created_stand_in_member` is true and no when Sam was already a housemate (my call).

In one transaction, same lock rule:

1. Set `ended_on` to the group's today.
2. Clear the stamp (`covering_member_id` and `stand_in_id`) on turns strictly after today. Today's
   turn and past turns keep Sam.
3. Turns of Raph's that Sam handed on to someone else as a one-off stay with that person.
4. If Sam leaves: run the existing `MemberRemoval` for Sam, and include its reassigned turns and
   dropped covers in the response.

No text is sent to Raph. Raph's reminders resume for turns that are theirs again. Reminders
already sent to Sam for those turns are not sent again to Raph, the same accepted gap as at the
start.

### Removing a member during a stand-in

- Removing Sam ends the stand-in first, then removes Sam.
- Removing Raph ends the stand-in first (Sam stays), then removes Raph as today.

Both happen inside the removal's transaction and are named in its response.

### One-off covers during a stand-in

- Sam is the responsible member for a stamped turn, so Sam can hand it on to another housemate
  with the existing flow. The turn becomes a one-off cover: `stand_in_id` is cleared.
- Sam cannot "take back" a stamped turn into nothing. The existing cancel on a stamped turn is
  rejected.
- Clearing a one-off cover on one of Raph's turns while the stand-in is open and the turn is
  eligible re-stamps it to Sam rather than returning it to Raph. This applies to the member
  cancel and to the admin override, so it belongs in `ShiftCover`.
- During the stand-in, the person allowed to take such a turn back is Sam, not Raph.
- A member who is absent for a turn cannot be chosen as its cover: left out of the member page's
  candidates for that turn, rejected by the member cover guard, rejected by the admin override.
  They receive no cover notice about that turn.
- Today's stamped turn: the admin override may put a different housemate on it, as it can for any
  turn today. Clearing the cover on it is rejected, because that would hand it to someone who is
  away.
- `Member.contactable` itself is unchanged, so Raph can still request a sign-in link and open
  their page.

### Texts

New `SmsMessage` kind, `stand_in_welcome`, with no shift. Fixed copy, not a rota template, along
the lines of: "Hi Sam, you're standing in for Raph at {house name}. Your turns and reminders are
here: {magic link}". No em dashes in any copy.

Every consumer of `SmsMessage::KINDS` must handle the new kind: the renderer, the SMS log and its
filters, the super-admin by-kind figures and spend. It must not be counted as a cover or move a
house to the `first_cover` funnel step.

### Admin API

- `POST /api/members/:id/stand_in` starts one for member `:id`. Returns the stand-in, both
  members, and the reverted covers.
- `DELETE /api/members/:id/stand_in` ends it. Param: whether the stand-in member leaves.
- `MemberSerializer` gains the member's open stand-in in either role, so the members list can show
  it without a second request.
- Shift payloads gain a flag saying the cover is a stand-in, so screens can word it differently
  from a one-off cover.

### Admin screen

On the members list:

```
Raph    Away · Sam is standing in since 8 Dec        [End stand-in]
Sam     Standing in for Raph since 8 Dec
Ciara                                                [Set up a stand-in]
```

- "Set up a stand-in" opens a dialog: who (new person with name and phone, or pick a housemate),
  from when. On success it lists any covers that were reverted.
- "End stand-in" opens a confirm with the "Sam is leaving the house too" choice. It is on by
  default only when Sam was added for the stand-in (see Ending a stand-in).
- A stand-in that has been set up but not started yet reads "Sam stands in from 8 Dec".

### Member pages

- Sam: stamped turns appear as turns Sam is covering for Raph, with the existing "covering"
  styling. Sam can hand one on. There is no take-back control on a stamped turn.
- Raph, while away: a banner, "You're away. Sam is standing in for you." Stamped turns show no
  take-back control. The server rejects it too.
- House feed and admin shift views: a stamped turn reads as Sam standing in for Raph.

Soft Clay styling, existing components, existing motion rules.

## Left to the builder

- Names of services, the serializer shape, and where the stamping call sits inside
  `ShiftGenerator`, within the lock rule above.
- Exact wording of dialogs and banners, in the product's voice.
- Whether the start and end actions share one service.
- Spec layout. The behaviours above are the acceptance list; the lock rule and the regeneration
  rules need specs that would fail without them.

## Calls I made that Bass has not confirmed

1. Ending a stand-in removes Sam from the house by default, with a choice to keep them.
2. Covers Raph had agreed to take for others are reverted and named, not passed to Sam.
3. A stand-in cannot start before today, and today's turn stays Raph's.
4. No text to Raph at the start or the end.
5. Sam stands in for one person at a time.
6. Reminders already sent before a start or an end are not sent again to the other person.
7. Guards use the turn's date against the stand-in's start date, so a stand-in set up ahead of
   time already blocks Raph from taking covers inside it.
