import type { BarTone } from "@/components/charts/bars";

import {
  DEFAULT_TRAFFIC_RANGE,
  TRAFFIC_RANGES,
  type BrowserFamily,
  type DeviceClass,
  type OsFamily,
  type TextKind,
  type TrafficFunnelStep,
  type TrafficRange,
  type VisitDimension,
} from "./api/super-admin-traffic";
import { formatCount } from "./charts";
import { formatCalendarDate } from "./date";
import { FUNNEL_STEP_LABELS, formatRate, plural } from "./hq-overview";

/**
 * The words and the judgement behind HQ's traffic page.
 *
 * Its sibling is ./hq-overview.ts, and the division is the same one: shape in
 * ./api/super-admin-traffic.ts, MEANING here. If you arrived looking for what a
 * key is called, that is the other file; this one decides what it says.
 *
 * Everything here is pure and takes its inputs as arguments. It exists because
 * this is a page where a wrong word is a wrong decision: a rate must never be
 * rounded to a whole percent, a rate over 100% must be shown rather than
 * hidden, "not tracked yet" must not read as zero, and one series — members
 * most recently seen — is a moving column that a plain label would turn into a
 * growth chart. Each of those is a sentence, and each is tested.
 */

// --- The range picker -------------------------------------------------------

/** What each window is called on the segmented control, and under it. */
export const RANGE_LABELS: Record<TrafficRange, string> = {
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
};

/**
 * The `?range=` in the URL, turned into a window the API will accept.
 *
 * Anything unrecognised falls back to the default rather than being forwarded:
 * Rails answers 400 for an unknown range, and a hand-edited URL or a stale
 * bookmark should show the operator thirty days, not an error page. Rails keeps
 * its own allowlist regardless — this is the page being forgiving, not the API
 * being loose.
 *
 * Next hands back an array when a parameter is repeated (`?range=7d&range=90d`),
 * which is a thing a link cannot produce and a person can. The first value
 * wins, because that is the one they typed first.
 */
export function parseRange(value: string | string[] | undefined): TrafficRange {
  const first = Array.isArray(value) ? value[0] : value;
  const found = TRAFFIC_RANGES.find((range) => range === first);
  return found ?? DEFAULT_TRAFFIC_RANGE;
}

/** The href for a range, so the picker and any deep link agree on one spelling. */
export function rangeHref(range: TrafficRange): string {
  return `/super-admin/traffic?range=${range}`;
}

// --- The funnel -------------------------------------------------------------

/**
 * What each of the eight steps is called, in the product's words.
 *
 * The last six are the overview's OWN labels, imported rather than rewritten:
 * Rails gives both surfaces the same keys because they are the same ladder
 * counted two ways, and two names for one rung is how two pages start
 * disagreeing about what a house did.
 */
export const TRAFFIC_STEP_LABELS: Record<TrafficFunnelStep, string> = {
  landing_views: "Landed on the site",
  signed_in: "Signed in",
  ...FUNNEL_STEP_LABELS,
};

/**
 * The note under a funnel bar: how this step did against the one above it.
 *
 * NEVER CAPPED. A step can convert above 100% — step 4 does it routinely,
 * because `timezone_confirmed_at` is re-stamped every time an admin saves the
 * house settings, so an established house lands in it without ever having been
 * in step 3's count. Clamping that to "100%" would hide the one thing the
 * number is telling you. It is called out in words instead, so a reader knows
 * it is a fact about the window rather than a broken sum.
 *
 * A missing rate is not a zero either, and the two reasons for one are
 * different: the step above is not counted at all, or nobody reached it.
 */
export function funnelRateNote(
  rate: number | null,
  previous: { label: string; tracked: boolean; count: number | null } | null,
): string | null {
  // Step 1 has nothing above it to be a share of.
  if (previous === null) return null;

  // The step above is QUOTED rather than folded into the sentence. Half these
  // labels are verb phrases — "A reminder arrived", "Put people on a rota" —
  // and a sentence built around one reads as broken English ("nobody a reminder
  // arrived"). Quoting names the bar instead of trying to conjugate it.
  const above = `“${previous.label}”`;

  if (rate === null) {
    if (!previous.tracked) return `No rate yet — ${above} isn't counted`;
    return `No rate — nothing reached ${above}`;
  }

  if (rate > 100) return `${formatRate(rate)} of ${above} — more arrived here than above`;

  return `${formatRate(rate)} of ${above}`;
}

// --- Beside the funnel ------------------------------------------------------

/**
 * The median time from signing in to a first text arriving, as a figure.
 *
 * Hours below two days, days above — "68.0h" is a number nobody converts in
 * their head. One decimal either way: the API computed it to a tenth and a
 * figure never renders coarser than it was computed (project rule, BLO-1454).
 */
export function formatMedianHours(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/**
 * The line under it, which is always about how much to trust it.
 *
 * The sample is published because this median is survivorship-biased by
 * construction: a house only appears in it once it has actually sent its first
 * text, so the ones still stuck in onboarding are missing rather than dragging
 * it up. Four houses and four hundred deserve different amounts of confidence,
 * and "not enough data" is the honest answer to nil — never 0h.
 */
export function medianHoursNote(hours: number | null, sample: number): string {
  if (hours === null) return "Not enough data in this range";
  return `from ${sample} ${plural(sample, "house", "houses")} that got there`;
}

/**
 * The leak: people who signed in inside the window and still have no house.
 *
 * Read as of NOW, not as of the sign-in — somebody who signed in on Tuesday and
 * made their house on Wednesday converted, and counting them here for the rest
 * of the window would make the leak look permanently worse than it is.
 */
export function leakNote(count: number): string {
  if (count === 0) return "Everybody who signed in made a house";
  return "Got through the door and no further";
}

// --- Where the visits came from ---------------------------------------------

/**
 * The six columns under the funnel, and what each says when it is empty.
 *
 * The empty states are the point of this constant. An empty column has quite
 * different causes here and they must not read alike:
 *
 *   referrers  nobody was linked here, or everybody arrived directly. A direct
 *              visit carries no referrer at all, so an empty column is normal
 *              for a site whose traffic is word of mouth.
 *   cities     NOT a fact about traffic. The `cf-ipcity` header only arrives
 *              once the Cloudflare zone's "Add visitor location headers"
 *              transform is switched on, so this column is empty however many
 *              people visit. Saying "no cities" would read as "nobody visited",
 *              which is false and is exactly the misreading the funnel's step 1
 *              above it would then confirm. The country column carried this
 *              warning until the domain was proxied and it started arriving.
 *   the rest   nobody visited, near enough: every request carries a user agent
 *              or a client hint, and every one that reaches Cloudflare carries a
 *              country, so a visit almost always lands in a bucket.
 *
 * The ORDER of the keys is the order the columns are drawn in, and it is what
 * makes the panel's two rows of three read as two questions rather than six
 * lists: where the visit came from, then what it arrived on.
 */
export const VISIT_COLUMNS: Record<VisitDimension, { heading: string; empty: string }> = {
  referrers: {
    heading: "Which site linked here",
    empty: "Nothing linked here in this window. A visit typed in or tapped from a text carries no referrer.",
  },
  countries: {
    heading: "Country",
    empty: "No visit in this window.",
  },
  cities: {
    heading: "City",
    empty: "City arrives once Cloudflare's visitor location headers are switched on for the zone. The header is not sent before that.",
  },
  devices: {
    heading: "Device",
    empty: "No visit in this window.",
  },
  browsers: {
    heading: "Browser",
    empty: "No visit in this window.",
  },
  operating_systems: {
    heading: "Operating system",
    empty: "No visit in this window.",
  },
};

/**
 * The three device classes in the product's own words, which are the words the
 * privacy page uses for the same three: a phone, a tablet or a computer.
 */
export const DEVICE_LABELS: Record<DeviceClass, string> = {
  mobile: "Phone",
  tablet: "Tablet",
  desktop: "Computer",
};

/**
 * The browser and system families as a person writes them, from the lowercase
 * words Rails stores. "iOS" and "macOS" are the two that matter: a column that
 * printed them as "Ios" and "Macos" would look like a page that does not know
 * what it is talking about.
 *
 * "Other" is a real bucket and gets a real label. It is every engine the derivation
 * could not name, and the honest thing to show is that it was counted.
 */
export const BROWSER_LABELS: Record<BrowserFamily, string> = {
  chrome: "Chrome",
  safari: "Safari",
  firefox: "Firefox",
  edge: "Edge",
  samsung: "Samsung Internet",
  other: "Other",
};

export const OS_LABELS: Record<OsFamily, string> = {
  ios: "iOS",
  android: "Android",
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  other: "Other",
};

/**
 * How many BROWSERS those visits came from: the one thing step 1 cannot say
 * about itself.
 *
 * TWO FORMS, and which one to use is decided by whether the count is already on
 * the screen. `visitorsNote` stands on its own and prints the count;
 * `visitorsClause` attaches to a count somebody has already read. Printing
 * "1,420" twenty pixels under a bar labelled "1,420 views" is how a reader
 * starts wondering which of the two numbers is the real one.
 *
 * THEY ALSO DISAGREE ABOUT ONE WORD, on purpose. The funnel's first bar counts
 * VIEWS — that is its unit, printed on the bar — so its clause says "views
 * each". The visits panel is a breakdown of VISITS from its heading down, so its
 * sentence says visits and drops the noun from the ratio rather than calling one
 * number two things in a row. One word per surface, and never both on one.
 *
 * VISITORS MEANS BROWSER-DAYS in both, which is why VISITORS_CAVEAT travels with
 * the figure. A landing view counts as a visitor when it was the first one that
 * browser made THAT DAY, decided from a code hashed with a salt that changes at
 * midnight and never kept. One browser back on three days is three; one that
 * reloaded thirty times this morning is one. That is also the whole reason the
 * figure costs no cookie and no consent banner: nothing survives the night to
 * match two visits with.
 *
 * NULL when nothing was counted at all. The sentence would be "0 visits from 0
 * visitors", which says less than the zero-length bar already does.
 *
 * ZERO VISITORS AGAINST REAL VISITS IS NOT ZERO, it is NOT COUNTED. Every visit
 * from before the visitor code shipped, and every visit on a deploy with no
 * shared secret, carries no code at all and cannot be counted as a browser. A
 * confident "0 visitors" under 1,420 visits would be a lie with a number on it,
 * so that case gets words instead.
 *
 * One decimal on the ratio, like every other figure here (project rule): 1.6,
 * never 2.
 */
const VISITORS_NOT_COUNTED = "Visitors aren't counted in this window";

function browsers(visitors: number): string {
  return `${formatCount(visitors)} ${plural(visitors, "visitor", "visitors")}`;
}

/** "1,420 visits from 887 visitors (1.6 each)" — where no count is on screen yet. */
export function visitorsNote(visits: number, visitors: number): string | null {
  if (visits === 0) return null;
  if (visitors === 0) return VISITORS_NOT_COUNTED;

  const each = (visits / visitors).toFixed(1);
  const counted = `${formatCount(visits)} ${plural(visits, "visit", "visits")}`;

  return `${counted} from ${browsers(visitors)} (${each} each)`;
}

/** "from 887 visitors (1.6 views each)" — where the count is already on the bar. */
export function visitorsClause(views: number, visitors: number): string | null {
  if (views === 0) return null;
  if (visitors === 0) return VISITORS_NOT_COUNTED;

  return `from ${browsers(visitors)} (${(views / visitors).toFixed(1)} views each)`;
}

/**
 * What "visitor" means, printed ONCE on the page, under the visits panel and
 * beside the figure it explains.
 *
 * It used to sit under the funnel card as well, which put two copies of the same
 * paragraph four hundred pixels apart and, on a day with no traffic, put both of
 * them under no figure at all. A caveat with nothing to qualify is not caution,
 * it is noise, and the second copy taught a reader that the page repeats itself.
 */
export const VISITORS_CAVEAT =
  "A visitor is a browser on a day, counted from a code that is thrown away at midnight, so somebody who came back on another day counts twice and nothing here can tell that they did.";

/**
 * The line under the six columns: how much of step 1 they could account for.
 *
 * Every column leaves out the visits its property was missing from, so the rows
 * never add up to the funnel's first bar, and a reader who notices that is owed
 * the reason rather than left to assume the page is broken. One decimal, like
 * every other rate here.
 *
 * `referred` MUST be the payload's `visits.referred_count` and never the sum of
 * the referrer rows. The list stops at ten hosts, so from the eleventh onwards a
 * summed figure is smaller than the truth and looks exactly as plausible.
 *
 * And the sentence stops at what is known. It does NOT say the remaining visits
 * were direct, because a missing referrer has at least three causes that cannot
 * be told apart from a stored row: somebody typed the address or opened it from
 * a text, the referring page sent no referrer at all under its own policy, or
 * the visit came from one of our own pages and the browser dropped it before the
 * event was sent. "Arrived from another site" is the only half of that anybody
 * can act on.
 */
export function visitsCoverageNote(referred: number, views: number): string {
  if (views === 0) return "No visit was counted in this window.";

  const share = formatRate((referred / views) * 100);
  const counted = `${formatCount(referred)} of ${formatCount(views)}`;

  return `${counted} ${plural(views, "visit", "visits")} arrived from another site (${share}). The rest carried no referrer, which can mean a typed address, a link from a text, or a browser that withheld it.`;
}

// --- The weekly series ------------------------------------------------------

/** "7 Sept" — the Monday a bucket starts on. The API sends a plain date. */
export function weekLabel(weekStarting: string): string {
  return formatCalendarDate(weekStarting);
}

/** "Week of 7 Sept" — the same thing where it has to stand on its own. */
export function weekOfLabel(weekStarting: string): string {
  return `Week of ${weekLabel(weekStarting)}`;
}

/**
 * The three kinds of text, in the product's words rather than the column's, with
 * the pigment the plan names for each.
 *
 * The order is the ORDER THEY STACK, and it is not the plan's listing order.
 * Reminder (lilac, hue 290) and cover notice (sky, hue 234) are the closest two
 * hues in the set — the dataviz palette validator scores that pair at ΔE 14.8
 * for normal vision, under its floor of 15 — so the peach segment is put between
 * them and the two never share an edge. Identity is carried by the legend and by
 * the table of the same numbers underneath, never by colour alone.
 */
export const TEXT_KIND_SERIES: ReadonlyArray<{
  kind: TextKind;
  label: string;
  tone: BarTone;
}> = [
  // "Reminder lilac": grape is lilac's loud cut, the same hue at the lightness a
  // chart mark needs. A sticker pastel here would sit at 1.09:1 on the track.
  { kind: "reminder", label: "Reminders", tone: "grape" },
  // Mint sits between grape and peach so it shares an edge with neither sky nor a near hue.
  { kind: "stand_in_welcome", label: "Stand-in welcomes", tone: "mint" },
  { kind: "member_login", label: "Personal links", tone: "peach" },
  { kind: "cover_notice", label: "Cover notices", tone: "sky" },
];

/**
 * The five small multiples under the texting chart, and the caveat each one
 * needs to be read with.
 *
 * `members_last_seen` is the one that would mislead without its note. It counts
 * members whose LAST seen moment falls in that week — one moving column, so a
 * housemate who has opened their link every week for a year appears exactly
 * once, in this week. The series therefore rises towards the present by
 * construction. The label says "most recently seen" for that reason and must
 * keep saying it.
 */
export const WEEKLY_SIGNALS = [
  {
    key: "covers",
    label: "Covers",
    note: "One housemate taking another's turn — the product's one engagement signal.",
    /** Each week is its own event count, so a range total means something. */
    summable: true,
  },
  {
    key: "active_houses",
    label: "Active houses",
    note: "Houses a text actually reached that week. Delivered, not sent.",
    // A distinct count of houses cannot be added across weeks: the same house
    // active every week is one house, not thirteen.
    summable: false,
  },
  {
    key: "active_users",
    label: "Active people",
    note: "Signed in or seen that week, including people who never made a house.",
    summable: false,
  },
  {
    key: "members_last_seen",
    label: "Members most recently seen",
    note: "A member counts in the week they were LAST seen, so this rises towards today by construction.",
    summable: false,
  },
  {
    key: "new_houses",
    label: "New houses",
    note: "Houses created that week — the top of the funnel, drawn week by week.",
    summable: true,
  },
] as const satisfies ReadonlyArray<{
  key: "covers" | "active_houses" | "active_users" | "members_last_seen" | "new_houses";
  label: string;
  note: string;
  summable: boolean;
}>;

export type WeeklySignal = (typeof WEEKLY_SIGNALS)[number];

// --- Failures ---------------------------------------------------------------

/**
 * A failure code's share of every failure in the range, at one decimal.
 *
 * Null is "there is nothing to be a share of" — no failures at all — and gets a
 * dash rather than 0.0%, which would read as "this code accounts for none of
 * them".
 */
export function formatShare(share: number | null): string {
  return share === null ? "—" : formatRate(share);
}

/**
 * The line under the failures table: what the five rows leave out.
 *
 * The shares are all of `total`, which includes failures that carry no code at
 * all, so the rows visibly do not add up to a hundred. Saying so is what makes a
 * top five honest rather than a rounding mystery.
 */
export function failuresNote(total: number, uncoded: number, shown: number): string {
  if (total === 0) return "No text failed in this window";

  const codes = `${total} failed ${plural(total, "text", "texts")}`;
  const rest = total - shown;
  const parts = [codes];

  if (uncoded > 0) parts.push(`${uncoded} with no code`);
  if (rest > uncoded) parts.push(`${rest - uncoded} under other codes`);

  return `${parts.join(" · ")} — shares are of all ${total}`;
}
