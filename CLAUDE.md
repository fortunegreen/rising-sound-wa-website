# Rising Sound WA website: notes for Jon's Claude

Read this before changing anything in this repository. Claude Code reads this file automatically.

The repo belongs to Rising Sound WA and is hosted on Penny's Cloudflare account (she runs it for the committee).
Penny deploys and pushes to `main`. Jon works on branches and proposes changes.

## What this project is

| Part | What it is | Where it lives |
| --- | --- | --- |
| Public website | Astro static site, content edited through Keystatic | repo root, deployed as the Worker `rising-sound-wa-website` from `main` |
| Committee editing screen | Keystatic, GitHub mode, separate Worker | `wrangler.admin.jsonc`, Worker `rising-sound-wa-admin`, `admin.risingsoundwa.com.au` |
| Musicians Payments form | A page on the public site (`src/pages/musicians-payments.astro`) | public site |
| Musicians Payments Worker | Private Worker that stores submissions (D1 database + R2 bucket) and serves the protected admin list | `payments-worker/`, `payments.risingsoundwa.com.au` |
| Newsletter, contact, membership | A separate `email-worker`, in a different folder and repo | not in this repo |

Other docs in this repo: `README.md`, `DEPLOYMENT.md`, `ADMIN-SETUP.md`, `PAYMENTS-SETUP.md`, `EDITING.md`, `COMMITTEE-GUIDE.md`, `URL-MAP.md`.

## Hard rules

1. **Never run `wrangler deploy`, `wrangler d1 ...`, `wrangler r2 ...`, `wrangler secret ...` or any other command that
   changes Cloudflare**, and never run `npm run deploy` or `npm run deploy:payments`. Penny does all deployments and
   setup in her own account. Jon's Cloudflare login is read-only on purpose.
2. **Do not edit the root `wrangler.jsonc`.** It is deliberately tiny (name, assets, 404 handling). A past change to it
   added a database binding from Jon's own Cloudflare account, which would have broken the main site's build.
   If any tool offers to "add this binding to your config", answer **no**.
3. **Do not change the IDs and settings in `payments-worker/wrangler.jsonc`** (database ID, bucket name, route,
   `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `NOTIFY_*`). They point at Penny's Cloudflare account. Your own Cloudflare IDs
   must never go into this repo.
4. **Never commit secrets or real personal data.** That includes `.env`, `.dev.vars`, API keys, tokens, bank or super
   details, ABNs, dates of birth, addresses, or exported submissions. Use obviously fake data for tests.
5. **Work on a branch, never on `main`.** Name it for the job (for example `jon/events-page-tweak`). Open a pull request
   and tell Penny. Do not merge your own pull request.
6. **Do not weaken the payments protections** (see below) without asking Penny first.
7. If a change needs something that is only possible in Cloudflare, Resend or Stripe, **write down exactly what is
   needed and stop.** Penny does that part.

## Working locally

```
npm install
npm run dev        # local site and Keystatic editor at /keystatic (local storage)
npm run build      # static site into dist/
```

- `.env` is local only and ignored by git. `.env.example` shows the names of the variables.
- Do not run the Worker code against the real Cloudflare account. If you need to test `payments-worker/`, use
  `wrangler dev` with local (simulated) D1 and R2 only, and fake data.

## Content and design conventions

- Content (events, artists, gallery, settings) is stored as files edited through Keystatic. Prefer editing content
  through Keystatic or by following the existing file format. Check `keystatic.config.tsx` first.
- Australian English (colour, organisation).
- Keep pages light: no new tracking scripts, no external fonts or widgets without asking.
- Check the site at phone width as well as on a desktop.
- After changes, `npm run build` must pass with no errors.

## The Musicians Payments system (sensitive: read carefully)

It collects names, contact details, dates of birth, home addresses, ABNs, bank account details and super fund details
from musicians, plus a tax invoice upload. Treat everything it stores as confidential.

How it is protected today:

- **The form** (`/musicians-payments/`) is hidden from the main menu and the sitemap and is set to `noindex`.
  It posts to `payments.risingsoundwa.com.au/submit`. The Worker only accepts requests from the Rising Sound WA
  website origins, rate-limits submissions, uses a honeypot field, and only accepts PDF, JPG or PNG invoices up to 10 MB.
- **The private list** (`payments.risingsoundwa.com.au/admin`, including invoice downloads) sits behind
  **Cloudflare Access**: only named email addresses on one Allow policy get in, with a one-time email code and then
  **multi-factor authentication**. The Worker also verifies the Access token itself. Adding or removing a person is
  done by Penny in Cloudflare Zero Trust, never in code.
- **Storage** is a private D1 database and a private R2 bucket (no public URL, no `workers.dev` address).
- **Email alert** to Jon contains only a reference number and a link to the admin page. **Do not add personal,
  bank or super details to any email, log line, error message or analytics.** This was an explicit decision.
- **No Tax File Numbers.** The form must never ask for one.
- The Worker's `/admin` pages have a strict content-security policy, escaped output and an origin check on actions.
  Deleting an entry requires typing its reference number.

Things to keep in mind:

- The public site has a wildcard route `*.risingsoundwa.com.au/*`. Any new subdomain Worker needs its own specific
  route (the payments Worker has one) or the public site will answer for it.
- A Cloudflare firewall rule, "Block admin and config probes", blocks paths such as `/admin` on the zone. The payments
  hostname is exempted by name. If a new hostname uses paths like `/admin`, `/config` or `.log`, tell Penny so the rule
  can be updated.
- **Retention:** how long these details are kept and who deletes them is a decision for the committee (check with the
  treasurer or accountant). Do not build automatic exports or copies of the data elsewhere.

## Ticketing (planned, not live)

Ticket sales on the site (Stripe Checkout + Resend + a printable door list) have been designed separately and are not
merged. Do not start building it from scratch. Ask Penny first, because it will be applied as small patches on top of
the current site.

## When in doubt

Stop and ask Penny. State what you want to change, which files it touches, and whether it touches Cloudflare, secrets or
the payments data.
