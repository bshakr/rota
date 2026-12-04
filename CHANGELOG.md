# Changelog

## 2026-12-04

### Added

- **A housemate who also helps run the house can open the dashboard from their own rota page.**
  The link appears only for housemates it has been switched on for, and the dashboard still asks
  them to sign in. [#78](https://github.com/bshakr/rota/pull/78)
- **A temporary housemate can stand in for someone who is away.** An admin sets it up from the
  members screen. The stand-in gets the away housemate's turns and reminders in every rota until
  the admin ends it, and nobody else's turns move.
  [#81](https://github.com/bshakr/rota/pull/81)

### Changed

- **The api runs on Ruby 3.4.13 with patched Rails and other gems.** This clears the security
  advisories against the old versions and gets the checks that gate every deploy passing again.
  [#79](https://github.com/bshakr/rota/pull/79)
- **The web app's packages are up to date on security fixes**, including Next 16.5 and Sentry.
  Its audit goes from 29 advisories, 4 of them critical, to 5 moderate ones that sit in a
  build-time Sentry plugin and need a major Sentry upgrade to clear.
  [#80](https://github.com/bshakr/rota/pull/80)

## 2026-10-12

### Changed

- **A failed text is retried for about two hours, not six minutes**, so a short internet drop no
  longer loses a reminder. A day-of or earlier reminder is dropped rather than sent after its shift's
  day, and a login link is dropped once it is 15 minutes old. When Twilio may already have taken a
  text before the connection broke, the job asks Twilio before sending it again.
  [#74](https://github.com/bshakr/rota/pull/74)
- **The api runs its background jobs as threads in the web process**, one process instead of five,
  cutting its idle memory by about three quarters. A watchdog restarts the api if the job runner
  dies, shutdown gives jobs and requests time to finish, and the new-signup alert can no longer
  text the operator twice. [#75](https://github.com/bshakr/rota/pull/75)

## 2026-10-08

### Added

- **Several reminders per rota, each with its own message**, including reminders that go out after
  the shift day, such as a follow-up the next morning. A rota can have up to ten, each set to some
  days before, on the day, or up to 14 days after, all at the rota's send hour. Reminders now live
  in a `rota_reminders` table with a signed `days_before`, and a text is claimed once per shift per
  reminder rather than once per shift per offset, so two reminders on the same day both send.
  Existing rotas are converted in the migration with their current message, so members see no
  change. Cover notices use the earliest reminder that is not after the shift, else a fixed text.
  The old `reminder_offsets` and `message_template` columns stay for one release and are kept in
  step; [BLO-1949](https://linear.app/bloombase/issue/BLO-1949) drops them. Decision record:
  `docs/adr/0001-reminders-are-records-with-their-own-message-and-signed-timing.md`. (#72)

## 2026-09-15

### Added

- **How many browsers** those landing views came from, counted without a cookie and therefore still
  without a consent banner. Each landing view arrives with a daily visitor code: a hash of the
  visit's network address and browser string with a salt derived from `ANALYTICS_SHARED_SECRET` and
  the UTC date, computed server-side, sent to Rails in an `X-Analytics-Visitor` header and never in
  the properties body. A new `daily_visitors` table claims it behind a unique index on
  `[day, digest]`, so the insert itself answers "first today?", and the answer lands on the event as
  `first_visit_today`. The salt changes at midnight and is never stored, so a code cannot be matched
  across two days by anybody, us included: there is no returning-visitor figure and there cannot be
  one. The super admin traffic page reads it as "1,420 views from 887 visitors (1.6 views each)" in
  step 1's footnote and under the visits panel, `analytics:funnel` prints it beside the landing
  views, and both say that a visitor means a browser on a day. Codes are deleted the day after the
  day they were made, by `analytics:prune` and by a new `prune_daily_visitors` recurring entry, which
  is also the first time the analytics pruner has been scheduled at all. (#71)

### Changed

- The privacy page says what the counting can now do, rather than a sentence that used to be true.
  It can tell whether two visits on the same day came from the same browser, and nothing more; the
  code behind that is kept for a day, is never stored next to a visit, and cannot be turned back
  into an address, which is still never recorded. The super admin visits panel lost the matching
  claim for the same reason. (#71)

## 2026-09-14

### Added

- A text to the operator when a brand new admin signs up: one SMS, a minute after the user row first
  appears, naming who signed up, their email, the house they made and how many admins that makes.
  The minute's wait is what makes it worth reading, because the sign-in callback fills in the email
  and name just after the row is created and the house arrives on the next request. It goes to
  `SIGNUP_ALERT_PHONE`, a new and optional env var: unset means nothing is enqueued at all, and a
  value that is set is normalised to E.164 at boot and refuses to boot if it does not parse. The
  alert writes no `sms_messages` row, so the spend page does not count its roughly 4p. (#67)

- `GET /api/shifts`: every upcoming turn of the house's running rotas in one request, ordered by
  due date then rota name, the same order the member feed uses, and each turn carries the
  `rota_name` it belongs to so a caller never has to look the name up in a second answer. The
  per-rota `GET /api/rotas/:rota_id/shifts` is unchanged and the rota screen still reads it.
- Soft Clay for the WorkOS sign-in page: `docs/authkit/` holds the custom CSS to paste into the
  AuthKit branding editor, the dashboard recipe (wordmark, colours, Outfit, dark mode) and a
  Playwright script that previews the CSS against the live hosted page. No app code changes; the
  page is styled in the WorkOS dashboard. (#60)
- The super admin traffic funnel's first step is a real number. Landing views are counted from the
  `landing_view` events the homepage already posts, so the bar, its rate to "signed in" and the note
  saying what a browser count misses all render like every other step. The `page_views` table the
  plan reserved for this is not being built, and neither is Plausible. (#69)
- **Where visits come from**, a panel under that funnel: the sites that linked here, the countries,
  and phone against tablet against computer. Each is a coarse, identifier-free property recorded per
  visit — the referring site's HOST only, never the page on it and never the query; the country from
  Cloudflare's `cf-ipcountry` header, which is not sent while the domain is DNS-only there and is
  simply omitted; and one of three device classes from a client hint. No cookie, no visitor id, no
  IP address stored, no user agent stored, and nothing in a row to tell two visits apart with. The
  browser is not allowed to set the country or the device class: both are derived server-side and
  overwrite anything the body claimed. `analytics:sources` prints the same three as tables, each
  with a `(none)` row for the visits the property was missing from. (#69)
- Three more coarse facts on that panel, which now reads as six columns in two rows: where a visit
  came from (site, country, **city**) and what it arrived on (device, **browser**, **operating
  system**). The city is Cloudflare's `cf-ipcity` and is only kept beside a country, because a city
  with no country is not the output of a working lookup; the finer location headers a network can
  send — a postcode, a region, a latitude and longitude — are never read at all. The browser and the
  system are FAMILIES and never versions: one of `chrome, safari, firefox, edge, samsung, other` and
  one of `ios, android, macos, windows, linux, other`, from the `sec-ch-ua` and `sec-ch-ua-platform`
  client hints, falling back to a user agent that is still matched and discarded rather than stored.
  All three are derived server-side like the country and the device class, so a value posted by hand
  is dropped on the way through. The city column is empty until the Cloudflare zone's "Add visitor
  location headers" transform is switched on, and says so. `analytics:sources` prints the three new
  tables too. (#70)

### Changed

- The admin dashboard loads in two round trips and streams its shell. It used to fetch in four
  rounds, one of them a request per running rota, so a busier house waited longer, and nothing at
  all painted until the last answer arrived. The nav, the wordmark and the theme toggle now paint
  on the first flush, before the check for a paused house has been answered at all. That check is
  the first round trip; the house's rotas, its people, every upcoming turn, the failed texts and
  the calendar preview are the second, all in flight together, and a dashboard-shaped skeleton
  holds the page while they land. (#66)
- Three trims to the API's request path. The delivery log's "show me the failures" query has an
  index that matches it (`member_id, status, created_at DESC, id DESC`), so a house with 20,000
  texts reads 87 buffers instead of 4,611. Rate-limit counters moved off the Solid Cache Postgres
  database into a per-process memory store, and the duplicate Rack::Attack instance the initializer
  was adding on top of the gem's own is gone. A member request resolves its token once instead of
  twice, and the member schedule attaches the rotas and housemates it has already loaded to the
  shifts instead of asking Postgres for them again: eleven queries down to seven. One payload
  difference, and only one: two housemates who share a name now come back in a fixed order on the
  member schedule, where before the ordering could not tell them apart and Postgres was free to
  return them either way round. (#68)
- Anonymous analytics events are kept for **180 days**, not 90. The traffic page's longest window is
  90 days, so pruning at 90 was deleting rows out of the far edge of a chart that was still drawing
  them. (#69)
- The privacy page said the site runs no analytics and no tracking. Both sentences predated the
  in-house event counting and were wrong. It now says plainly what is counted, what is never
  recorded, that the counting needs no cookie of its own, that the campaign cookie is functional and
  short-lived, and that anonymous counts are deleted after 180 days. (#69)
- Dropped the root `VERSION` file. Nothing read it, and it conflicted on every parallel pull
  request. (#55)
- The mailer's default sender moved from `hello@rota.monster`, a domain that does not exist, to
  `hello@bloombase.studio`, the same contact address the web app already uses. (#55)
- The homepage's hero note says sign-in is by email or Google; the sign-in screen offers both and
  more (#58).
- The super admin spend report is in **GBP**, everywhere. The business is in the UK and Twilio bills
  the account in pounds, so the old USD-only sum showed £0.00 settled next to six real charges.
  Twilio rows billed in pounds are now the settled figure and anything else keeps its own
  unconverted line. Anthropic still bills in dollars and is converted at `SPEND_GBP_PER_USD`, a
  configured rate published in the payload so the page can print what it converted at; with no rate
  set, Claude is reported in dollars, its pound figure is null rather than zero, and every total
  says in words that it leaves Claude out. The per-segment estimate is measured from the mean of the
  last ninety days of settled texts once twenty of them exist, and falls back to a configured
  `SMS_ESTIMATED_SEGMENT_COST_GBP` (default 0.04) before that. Env renames:
  `FIXED_MONTHLY_COST_USD` → `FIXED_MONTHLY_COST_GBP`, `SMS_ESTIMATED_SEGMENT_COST_USD` →
  `SMS_ESTIMATED_SEGMENT_COST_GBP`. Nothing about what houses are charged changes.

## [0.0.3.1] - 2026-09-13

### Added

- In-house analytics: ten named funnel events stored in an `analytics_events` table, with no third
  party, no SDK, no script in the page and no analytics cookie. The six that belong to a house are
  written by Rails in-process and fire only the first time each can be true; the four that happen
  before a house exists are posted to the app's own `/api/analytics` and forwarded to Rails behind
  `ANALYTICS_SHARED_SECRET`. A browser can send only three of the ten, so the numbers that matter
  cannot be forged. The landing page fires its view on mount and names which of its three calls
  to action was pressed, through a client wrapper that renders the same plain anchor as before
  and cannot delay the navigation.
- First-touch attribution: the UTM parameters and `ref` a visitor lands on `/` with are kept in an
  httpOnly functional cookie across the WorkOS round trip and stored once on the house at `/setup`
  (`groups.first_touch`), so a house can be traced back to what brought it.
- `members.first_opened_at`, the moment a housemate's magic link first worked, which is what makes
  "houses with a text delivered and two housemates opened within seven days" computable.
- `analytics:funnel`, `analytics:sources` and `analytics:prune` rake tasks, the last deleting
  anonymous events after ninety days. Runbook: docs/runbooks/analytics-funnel.md.

## [0.0.2.6] - 2026-09-14

### Added

- The homepage answers its objections. "How it works" lays out the three steps after
  the pair, a "What a housemate gets" card follows the hand-off card, and a six
  question "Questions" block sits before the closing panel. The questions block also
  emits a FAQPage JSON-LD graph built from the same array as the visible copy, so the
  structured data cannot drift from the page.
- Public /privacy and /terms pages, the first legal documents the app has had. They
  describe what the code actually does: disconnecting the calendar deletes the link
  and every event it brought, removing a housemate stops their link but keeps their
  name and number, nothing is deleted on a timer, there is no self-serve house delete,
  and Twilio, WorkOS and Anthropic each see a defined slice. Both paths are in the
  AuthKit proxy's unauthenticatedPaths so a logged-out visitor can read them.

### Changed

- The landing page's inline footer becomes a shared site footer, carrying the
  wordmark, the tagline, privacy, terms, a contact address and a "Made by
  bloombase.studio" link. The legal pages use the same footer at the prose measure.
  Design record: docs/superpowers/specs/2026-09-13-homepage-whose-turn-whos-home.md
  section 8.

## [0.0.2.5] - 2026-09-13

### Added

- The member page now ends with one quiet line, "Got a friend who needs a rota?
  Share rota.monster with them.", where the domain links to the homepage with
  `?ref=member`. A housemate is added by somebody else and only ever sees their own
  rota, so that page had no route back to the site and no name to pass on.

||||||| parent of 6b5f386 (v0.0.2.4 feat: homepage how it works, questions, housemate card, footer, privacy and terms)
## [0.0.2.3] - 2026-09-13

### Changed

- The homepage headline is now the phrase people search for, "The chore rota that
  texts your housemates", and "Whose turn? Who's home? Sorted." leads the paragraph
  under it. The Open Graph and Twitter card titles and the card image follow the
  same order.
- Homepage copy round one after the SEO, content and growth reviews: the hero makes
  the house calendar optional, both calls to action say the product is free, the
  example text message moves to a Saturday Ciara is actually home, "an hour later at
  most" becomes "within a couple of hours" to match the sync, the panel headings and
  reassurance strip stop repeating each other, and the wordmarks link home. The hero
  text column lost its entrance animation so the headline paints straight away.
  Design record: docs/superpowers/specs/2026-09-13-homepage-whose-turn-whos-home.md
  section 7.

## [0.0.2.2] - 2026-09-13

### Added

- Search and share metadata for the homepage. It now carries a real title ("The
  chore rota that texts your housemates · Rota Monster"), a description, a
  canonical URL, Open Graph and Twitter card tags, and a JSON-LD graph
  (Organization, WebSite, SoftwareApplication) with no price claim in it.
- An Open Graph card image at /opengraph-image, generated at build time in the
  Soft Clay look: lavender paper, a white pane, the wordmark, and the line the
  page leads with. It is served without a session, so link scrapers can fetch it.
- robots.txt and sitemap.xml. Everything behind a session or an SMS token is
  disallowed, including the household entry and member magic-link paths; the
  homepage is the one entry in the sitemap.

### Changed

- The document language is en-GB, matching the copy.
- Space Mono is no longer preloaded. It is only used on admin surfaces, and
  preloading it cost the landing page a font file it never renders.

## [0.0.2.0] - 2026-09-13

### Changed

- Rebuilt the marketing homepage around "Whose turn? Who's home? Sorted.": the hero
  shows a member feed with chore, away and event rows, a rota/calendar panel pair
  explains the house calendar sync (BLO-1667), a hand-off card shows an away
  housemate moved down the list, and a reassurance strip covers what nobody has to
  install. Design record: docs/superpowers/specs/2026-09-13-homepage-whose-turn-whos-home.md.

## [0.0.1.0] - 2026-09-13

### Changed

- Completed the Rota Monster rename across application identifiers, test fixtures,
  and documentation. Existing database names and connection settings are preserved.
