# Musicians Payments: one-off setup

The form at `/musicians-payments/` sends to its own private Worker, `rising-sound-wa-payments`.
Details go into a private Cloudflare database (D1) and invoices into private file storage (R2).
You read them at `https://payments.risingsoundwa.com.au/admin` after signing in. Nothing sensitive is emailed.

**Do steps 1 to 5 before the page goes live.** Until then the form shows an error when someone sends it.
Cloudflare's menu names below may differ slightly from what you see.

## 1. Create the storage
In Terminal, in this project folder:

```bash
npm install
npx wrangler login
npx wrangler d1 create rising-sound-payments --location oc
npx wrangler r2 bucket create rising-sound-invoices --location oc
```

- If it offers to add the database to your config, say no.
- Copy the `database_id` it prints into `payments-worker/wrangler.jsonc`, replacing `PASTE-DATABASE-ID-HERE`.
- If R2 isn't switched on for the account yet, turn it on in the Cloudflare dashboard first. It may ask for a payment card.
- Leave the bucket private: no public URL or custom domain.

## 2. Set who can see the list
Cloudflare dashboard → Zero Trust → Access → Applications → add a **self-hosted** application:

- Domain `payments.risingsoundwa.com.au`, path `admin`. Include the path, or musicians won't be able to send the form.
- Policy: **Allow**, with only the email addresses of the people who handle payments.
- Session length: 24 hours or less.

Then fill in two values in `payments-worker/wrangler.jsonc`:

- `ACCESS_TEAM_DOMAIN`: your team domain, like `something.cloudflareaccess.com` (no `https://`)
- `ACCESS_AUD`: the application's **AUD tag**

The list stays locked for everyone until both are right. Neither value is secret.

## 3. Email alerts (optional)
An alert contains the reference number only. Set `NOTIFY_FROM` (an address on your verified Resend domain) and
`NOTIFY_TO` in the same file. After step 4, run this and paste the Resend key when asked:

```bash
npx wrangler secret put RESEND_API_KEY -c payments-worker/wrangler.jsonc
```

## 4. Put the Worker online

```bash
npm run deploy:payments
```

Run this again whenever anything in `payments-worker/` changes. Pushing to GitHub does not update this Worker.

## 5. Test before going live
1. Open `https://payments.risingsoundwa.com.au/admin` in a private window. It must ask you to sign in.
2. Run `npm run build`, commit, and push the site.
3. Straight away, send the live form with made-up details and a dummy PDF. (The Worker only accepts forms sent from the live site, not preview links.)
4. Check it appears in the list and the invoice downloads, then delete it.

## Using it
- Newest unpaid forms are first. Open one to see the details, download the invoice, or mark it paid.
- Deleting removes the details and the invoice for good. Check with your treasurer or accountant how long records must be kept.
- To remove someone's access, take their email out of the Access policy.
