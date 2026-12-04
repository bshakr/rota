# Rota Monster

A rota is an ordered list of people taking turns at a named job on a recurring schedule.
Rota Monster keeps the list, works out whose turn it is, and texts them before their shift.
People who can't make it hand the turn on to someone else without an admin getting involved.

Design and rationale: [`docs/superpowers/specs/2026-09-12-rota-monster-soft-clay-design.md`](docs/superpowers/specs/2026-09-12-rota-monster-soft-clay-design.md)
is the Soft Clay visual direction, and [`docs/superpowers/specs/2026-07-13-rotamonster-design.md`](docs/superpowers/specs/2026-07-13-rotamonster-design.md)
is the product and scheduling design. Read them before changing anything structural. The
decisions in them were made on purpose.

Household member access: [`docs/household-entry.md`](docs/household-entry.md)
explains sharing the `/h/<slug>` entry link from dashboard settings, requesting
personal links by SMS, delivery limits, and API-first rollout checks.

Error reporting: [`docs/sentry-error-logging.md`](docs/sentry-error-logging.md) is the
production readiness plan for Sentry on both apps, including the privacy rules for what
may never reach it (member tokens, phone numbers, session credentials).

## Layout

```
apps/api    Rails 8.1, API-only. All business logic: scheduling, reminders, Twilio.
apps/web    Next.js. Admin UI behind WorkOS AuthKit, plus the member magic-link pages.
docs/       Specs.
```

Rails owns everything that matters. Next.js is a rendering and auth layer.

## Prerequisites

Versions are pinned in [`.tool-versions`](.tool-versions).

- Ruby 3.4.13
- Node 25.6.1
- PostgreSQL 16, running locally

```sh
brew install postgresql@16 && brew services start postgresql@16
```

## Boot the stack

```sh
git clone git@github.com:bshakr/rota.git rotamonster
cd rotamonster
cp .env.example .env          # then fill it in
```

Both apps read that single root `.env`. Nothing else needs a copy.

Install gems and create the databases:

```sh
cd apps/api
bin/setup --skip-server       # without the flag, setup boots the server and blocks
```

Then run these two processes side by side:

```sh
bin/rails s                   # API on http://localhost:3000
bin/jobs                      # Solid Queue worker + recurring scheduler
```

`bin/jobs` is not optional in development. Reminders, SMS sends and the daily shift
top-up are all background jobs, so without a worker they queue up and silently never run.
Or run one process, as production does: `SOLID_QUEUE_IN_PUMA=1 bin/rails s` runs Solid Queue
as threads inside Puma, with no `bin/jobs` (see `docs/runbooks/api-memory-on-the-mac-mini.md`).

Check it came up:

```sh
curl -i localhost:3000/up     # 200
```

The web app lands in `apps/web` and will run on **port 3001** — the API already owns 3000,
and the API's CORS config expects the browser to call it from `http://localhost:3001`.

## Secrets

Every secret is an environment variable, listed in [`.env.example`](.env.example). There is
deliberately **no `config/credentials.yml.enc`**: an encrypted file is only useful if the
key is shared, and `master.key` is gitignored, so it would have been undecryptable for
everyone but its author. One mechanism, one place to look.

In production, set the same variables plus `SECRET_KEY_BASE`.

## Databases

Database names, roles, and connection variables retain their existing identifiers
through the Rota Monster rename. No local or production database rename or migration
is required. Keep `HOUSEROTA_API_DATABASE_PASSWORD` when using the fallback password
setting; production database URLs continue to point at the existing databases.

Each environment runs two Postgres databases:

| Connection | Database (development) | Holds |
| --- | --- | --- |
| `primary` | `houserota_api_development` | The application schema. |
| `queue` | `houserota_api_development_queue` | Solid Queue's internal tables. |

Splitting them is the Rails 8 production default, and we extend it to every environment
so that `db/schema.rb` only ever describes the domain. A Solid Queue upgrade can never
show up as a diff in it.

**`DATABASE_URL` is production-only, and this is not a style preference.** A `DATABASE_URL`
names one database, and Rails applies it to whichever environment is booting — including
test. Point it at the development database and `bundle exec rspec` connects to your
development data and then tries to purge it. `config/application.rb` deletes `DATABASE_URL`
and `QUEUE_DATABASE_URL` outside production so this cannot happen; development and test take
their database names from `config/database.yml` alone.

To reach a Postgres that isn't the local default, use libpq's `PGHOST` / `PGPORT` / `PGUSER`
/ `PGPASSWORD`. They set *where* the server is, never *which* database. That is how CI talks
to its service container.

## Tests

```sh
cd apps/api
bin/ci                        # the whole gate: setup, RuboCop, gem audit, Brakeman, specs
```

`bin/ci` is exactly what GitHub Actions runs — the workflow invokes it rather than listing
its own steps, so a green `bin/ci` locally means a green PR. Add new checks to
`config/ci.rb`, not to the workflow.

Or run the pieces:

```sh
bundle exec rspec             # RSpec + FactoryBot; no spec may touch the network
bundle exec rubocop           # rubocop-rails-omakase
bin/brakeman                  # SAST
bin/bundler-audit             # gem CVEs
```

WebMock blocks outbound HTTP in the test environment, so a spec can never send a real
text message. Stub Twilio and WorkOS explicitly.

To prove the queue works end to end, with `bin/jobs` running in another terminal:

```sh
bin/rails runner script/solid_queue_smoke.rb
```

It enqueues a job and waits for a worker to finish it. CI runs the same script.
