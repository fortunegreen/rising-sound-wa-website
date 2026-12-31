// Musicians Payments: takes the form on /musicians-payments/, stores it privately,
// and shows it at /admin to people signed in through Cloudflare Access.
const MAX_FILE = 10 * 1024 * 1024;
const STATES = ['WA', 'ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC'];
const TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/submit') return await submit(req, env, ctx);
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return await admin(req, env, url);
      return new Response('Not found', { status: 404 });
    } catch (e) {
      // Log the error only, never the submitted details.
      console.error(url.pathname, e?.message);
      return json({ ok: false, error: 'Something went wrong at our end. Please try again later.' }, 500, cors(req, env));
    }
  },
};

/* ---------- public form ---------- */

const origins = (env) => env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
function cors(req, env) {
  const o = req.headers.get('Origin');
  return origins(env).includes(o) ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin' } : { Vary: 'Origin' };
}
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function submit(req, env, ctx) {
  const h = cors(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...h, 'Access-Control-Allow-Methods': 'POST' } });
  if (req.method !== 'POST') return json({ ok: false, error: 'Not allowed.' }, 405, h);
  if (!h['Access-Control-Allow-Origin']) return json({ ok: false, error: 'Not allowed.' }, 403, h);
  const { success } = await env.LIMITER.limit({ key: req.headers.get('CF-Connecting-IP') || 'unknown' });
  if (!success) return json({ ok: false, error: 'Too many tries. Please wait a minute and try again.' }, 429, h);
  if (Number(req.headers.get('Content-Length') || 0) > MAX_FILE + 100_000)
    return json({ ok: false, errors: { invoice: 'That file is over 10 MB. Please attach a smaller one.' } }, 413, h);

  let form;
  try { form = await req.formData(); } catch { return json({ ok: false, error: "We couldn't read that form. Please try again." }, 400, h); }
  if (form.get('website')) return json({ ok: false, error: "We couldn't accept that. Please reload the page and try again." }, 400, h);

  const { values: v, errors } = validate(form);
  const file = form.get('invoice');
  let bytes, ext;
  if (!file || typeof file === 'string' || !file.size) errors.invoice = 'Please attach your tax invoice.';
  else if (file.size > MAX_FILE) errors.invoice = 'That file is over 10 MB. Please attach a smaller one.';
  else {
    bytes = await file.arrayBuffer();
    ext = sniff(new Uint8Array(bytes));
    if (!ext) errors.invoice = 'Please attach a PDF, JPG or PNG.';
  }
  if (Object.keys(errors).length) return json({ ok: false, errors }, 422, h);

  await ensureTable(env);
  const id = crypto.randomUUID();
  const ref = 'RS-' + id.slice(0, 8).toUpperCase();
  const key = `${id}.${ext}`;
  await env.INVOICES.put(key, bytes, { httpMetadata: { contentType: TYPES[ext] } });
  try {
    await env.DB.prepare('INSERT INTO payments (id, ref, created_at, status, invoice_key, details) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, ref, new Date().toISOString(), 'new', key, JSON.stringify(v)).run();
  } catch (e) {
    await env.INVOICES.delete(key);
    throw e;
  }
  ctx.waitUntil(notify(env, ref));
  return json({ ok: true, ref }, 200, h);
}

export function validate(form) {
  const errors = {}, values = {};
  const text = (k) => String(form.get(k) ?? '').trim();
  const need = (k, max, msg) => {
    const s = text(k);
    if (!s) errors[k] = msg; else if (s.length > max) errors[k] = 'That is too long.';
    values[k] = s;
  };
  const digits = (k, re, msg) => { const s = text(k).replace(/[\s-]/g, ''); if (!re.test(s)) errors[k] = msg; values[k] = s; };
  need('name', 120, 'Please enter your full name.');
  need('email', 200, 'Please enter your email.');
  if (!errors.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = 'That email address looks wrong.';
  need('phone', 30, 'Please enter your phone number.');
  if (!errors.phone && values.phone.replace(/\D/g, '').length < 8) errors.phone = 'That phone number looks too short.';
  need('street', 200, 'Please enter your street address.');
  need('suburb', 100, 'Please enter your suburb or town.');
  need('gig', 200, 'Please tell us which gig this is for.');
  need('accountName', 120, 'Please enter the name on the account.');
  need('fundName', 160, "Please enter your super fund's name.");
  need('memberNumber', 40, 'Please enter your membership number.');
  values.state = text('state');
  if (!STATES.includes(values.state)) errors.state = 'Please choose a state.';
  digits('postcode', /^\d{4}$/, 'A postcode has 4 digits.');
  digits('bsb', /^\d{6}$/, 'A BSB has 6 digits.');
  digits('accountNumber', /^\d{4,10}$/, 'Please check the account number. Use digits only.');
  digits('abn', /^\d{11}$/, 'An ABN has 11 digits.');
  if (!errors.abn && !validAbn(values.abn)) errors.abn = "That ABN isn't valid. Please check the digits.";
  values.gst = text('gst');
  if (!['yes', 'no'].includes(values.gst)) errors.gst = 'Please choose yes or no.';
  values.usi = text('usi').replace(/\s/g, '').toUpperCase();
  if (values.usi && !/^[A-Z0-9]{8,20}$/.test(values.usi)) errors.usi = 'Please check the USI, or leave it blank.';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Perth' });
  values.dob = text('dob');
  if (!isDate(values.dob) || values.dob >= today || values.dob < '1900-01-01') errors.dob = 'Please enter your date of birth.';
  values.gigDate = text('gigDate');
  if (!isDate(values.gigDate) || values.gigDate < '2000-01-01') errors.gigDate = 'Please enter the date you played.';
  const amount = text('amount').replace(/[$,\s]/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) errors.amount = 'Please enter an amount, e.g. 250.00.';
  values.amount = errors.amount ? amount : Number(amount).toFixed(2);
  return { values, errors };
}
function isDate(s) {
  if (!/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
export function validAbn(s) {
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  return [...s].reduce((t, c, i) => t + (Number(c) - (i ? 0 : 1)) * w[i], 0) % 89 === 0;
}
// Go by the file's contents, not its name.
function sniff(b) {
  const starts = (...x) => x.every((n, i) => b[i] === n);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'png';
  return null;
}
const ensureTable = (env) => env.DB.prepare(
  'CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, ref TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL, invoice_key TEXT NOT NULL, details TEXT NOT NULL)').run();

// Optional alert. It carries the reference only, never anyone's details.
async function notify(env, ref) {
  if (!env.RESEND_API_KEY || !env.NOTIFY_FROM || !env.NOTIFY_TO) return;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.NOTIFY_FROM, to: [env.NOTIFY_TO], subject: `Musician payment form ${ref}`, text: `A new musician payment form has arrived (${ref}).\n\nSign in to see it: ${env.ADMIN_URL}` }),
    });
    if (!r.ok) console.error('notify failed', r.status);
  } catch (e) { console.error('notify failed', e?.message); }
}

/* ---------- admin (Cloudflare Access) ---------- */

const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Checks the Access sign-in here as well, so the list stays shut if Access is ever missing or misconfigured.
async function signedIn(req, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  const token = req.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  try {
    const [h, p, s] = token.split('.');
    const dec = (x) => JSON.parse(new TextDecoder().decode(b64(x)));
    const head = dec(h), claims = dec(p), issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
    if (head.alg !== 'RS256') return null;
    const { keys } = await (await fetch(`${issuer}/cdn-cgi/access/certs`)).json();
    const jwk = keys.find((k) => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(s), new TextEncoder().encode(`${h}.${p}`));
    const now = Date.now() / 1000;
    if (!good || claims.iss !== issuer || !(claims.exp > now) || (claims.nbf && claims.nbf > now + 60)) return null;
    if (![].concat(claims.aud).includes(env.ACCESS_AUD)) return null;
    return claims.email || null;
  } catch { return null; }
}

const PRIVATE = {
  'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

async function admin(req, env, url) {
  const who = await signedIn(req, env);
  if (!who) return new Response('Please sign in.', { status: 403, headers: PRIVATE });
  await ensureTable(env);
  const [, , action, id] = url.pathname.split('/');

  if (req.method === 'GET' && action === 'invoice') {
    const row = await env.DB.prepare('SELECT ref, invoice_key FROM payments WHERE id = ?').bind(id).first();
    const obj = row && (await env.INVOICES.get(row.invoice_key));
    if (!obj) return new Response('Not found', { status: 404, headers: PRIVATE });
    return new Response(obj.body, { headers: { ...PRIVATE, 'Content-Type': obj.httpMetadata.contentType, 'Content-Disposition': `attachment; filename="${row.ref}.${row.invoice_key.split('.').pop()}"` } });
  }
  if (req.method === 'POST') {
    if (req.headers.get('Origin') !== url.origin) return new Response('Not allowed', { status: 403, headers: PRIVATE });
    const row = await env.DB.prepare('SELECT * FROM payments WHERE id = ?').bind(id).first();
    if (!row) return new Response('Not found', { status: 404, headers: PRIVATE });
    if (action === 'status') {
      await env.DB.prepare('UPDATE payments SET status = ? WHERE id = ?').bind(row.status === 'paid' ? 'new' : 'paid', id).run();
    } else if (action === 'delete') {
      const f = await req.formData();
      if (String(f.get('confirm') || '').trim().toUpperCase() !== row.ref)
        return page(`<p>Nothing was deleted: the reference didn't match.</p><p><a href="/admin">Back to the list</a></p>`);
      await env.INVOICES.delete(row.invoice_key);
      await env.DB.prepare('DELETE FROM payments WHERE id = ?').bind(id).run();
    } else return new Response('Not found', { status: 404, headers: PRIVATE });
    return new Response(null, { status: 303, headers: { ...PRIVATE, Location: '/admin' } });
  }
  if (req.method !== 'GET' || action) return new Response('Not found', { status: 404, headers: PRIVATE });

  const { results } = await env.DB.prepare("SELECT * FROM payments ORDER BY status = 'paid', created_at DESC").all();
  const owing = results.filter((r) => r.status !== 'paid').length;
  return page(`<p>${owing} to pay, ${results.length - owing} paid. Signed in as ${esc(who)}.</p>${results.map(card).join('') || '<p>No forms yet.</p>'}`);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const day = (s) => s.split('-').reverse().join('/');
function card(r) {
  const d = JSON.parse(r.details);
  const rows = [
    ['Gig', `${d.gig}, ${day(d.gigDate)}`], ['Invoice total', `$${d.amount}`], ['ABN', d.abn], ['GST registered', d.gst],
    ['Account name', d.accountName], ['BSB', `${d.bsb.slice(0, 3)}-${d.bsb.slice(3)}`], ['Account number', d.accountNumber],
    ['Super fund', d.fundName], ['Membership number', d.memberNumber], ['USI', d.usi || 'Not given'], ['Date of birth', day(d.dob)],
    ['Address', `${d.street}, ${d.suburb} ${d.state} ${d.postcode}`], ['Email', d.email], ['Phone', d.phone],
    ['Received', new Date(r.created_at).toLocaleString('en-AU', { timeZone: 'Australia/Perth' })],
  ];
  return `<details><summary><b>${esc(d.name)}</b> <span>${esc(d.gig)}</span> <span>$${esc(d.amount)}</span> <em>${r.status === 'paid' ? 'Paid' : 'To pay'}</em> <small>${esc(r.ref)}</small></summary>
<dl>${rows.map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('')}</dl>
<p><a href="/admin/invoice/${r.id}">Download invoice</a></p>
<form method="post" action="/admin/status/${r.id}"><button>${r.status === 'paid' ? 'Mark as not paid' : 'Mark as paid'}</button></form>
<form method="post" action="/admin/delete/${r.id}"><label>To delete for good, type ${esc(r.ref)} <input name="confirm" autocomplete="off" required></label> <button>Delete</button></form></details>`;
}
const page = (body) => new Response(`<!doctype html><html lang="en-AU"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Musicians Payments</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:900px;margin:0 auto;padding:24px;color:#111;background:#fff}h1{font-size:26px}
details{border:1px solid #bbb;margin:12px 0;padding:14px}summary{cursor:pointer}summary span{margin-left:10px}em{font-style:normal;font-weight:700;margin-left:10px}small{color:#555;margin-left:10px}
dl{display:grid;grid-template-columns:minmax(110px,170px) 1fr;gap:6px 14px}dt{color:#555}dd{margin:0;overflow-wrap:anywhere;user-select:all}
form{margin:12px 0}button,input{font:inherit;padding:6px 12px}a{color:#7a4a00}</style><h1>Musicians Payments</h1>${body}</html>`, { headers: { ...PRIVATE, 'Content-Type': 'text/html; charset=utf-8' } });
