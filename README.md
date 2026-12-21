# SEO Audit - Next.js

A comprehensive SEO auditing tool for web pages with 50+ automated checks, built on Next.js.

## Features

- ✅ Title, meta description, and H1–H6 validation
- ✅ Image `alt` text and accessibility checks
- ✅ Internal/external/broken link analysis
- ✅ Schema.org validation
- ✅ Open Graph & Twitter Cards
- ✅ Accessibility checks (ARIA, landmarks, contrast)
- ✅ CMS & framework detection
- ✅ JSON/CSV export
- ✅ Robots.txt, sitemap, and llms.txt checks

---

## Requirements

Node.js 20.19 or newer (Next.js 16, React 19).

## Configuration

Set these environment variables in production (e.g. in the PM2 ecosystem file):

| Variable | Default | Purpose |
|---|---|---|
| `SHARE_SECRET` | random per process | Long random string used to sign audit results. Share links only accept results signed by this server. Without it, results audited before a restart can't be shared. Generate one with `openssl rand -hex 32`. |
| `TRUST_PROXY_HOPS` | `1` | Number of reverse proxies (Apache/nginx) in front of the app. Used to read the real client IP for rate limiting. Set to `0` if the app is exposed directly. |
| `PAGESPEED_API_KEY` | – | Google PageSpeed Insights API key for `/api/pagespeed`. |
| `SHARE_STORE_DIR` | `./.shared-audits` | Where shared audits are stored. |
| `SEO_AUDIT_ALLOW_PRIVATE_HOSTS` | – | **Development only.** `1` allows auditing localhost/private addresses. Never set this on a public server. |

## Security

The tool fetches URLs chosen by its users, so every outbound request goes through `lib/fetch/request.ts`, which:

- allows only `http`/`https`, ports 80, 443 and 1024+, and no credentials in URLs;
- checks the **resolved** IP address at connect time and refuses private, loopback, link-local, cloud-metadata and other reserved ranges (IPv4 and IPv6);
- re-checks every redirect hop;
- enforces an overall deadline and a body size limit.

All API routes are rate limited per client IP (in memory, per process).

## Local Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to use the UI.

---

## Tests

```bash
npm test
```

`tests/fixtures/` holds well-built pages (German, French, English with only external CSS) that must
produce no issues except the ones listed as true, plus a deliberately broken page whose problems
must all be found. When a check reports something wrong about a real site, add a fixture that
reproduces it before changing the check.

## Production Build

```bash
npm run build
npm start
```

---

## Server Installation (Example)

### 1. Upload files

```bash
sudo mkdir -p /var/www/seo-audit
scp -r ./* user@server:/var/www/seo-audit/
```

### 2. Install dependencies

```bash
cd /var/www/seo-audit
npm install
```

### 3. Build

```bash
npm run build
```

### 4. Run with PM2

```bash
sudo npm install -g pm2
pm2 start npm --name "seo-audit" -- start
pm2 save
pm2 startup
```

### 5. Apache proxy example

Create `/etc/apache2/sites-available/seo-audit.conf`:

```apache
<VirtualHost *:80>
    ServerName seo.yourdomain.com

    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:3000/
    ProxyPassReverse / http://127.0.0.1:3000/

    ErrorLog ${APACHE_LOG_DIR}/seo-audit-error.log
    CustomLog ${APACHE_LOG_DIR}/seo-audit-access.log combined
</VirtualHost>
```

Enable Apache modules and the site:

```bash
sudo a2enmod proxy proxy_http
sudo a2ensite seo-audit
sudo systemctl restart apache2
```

---

## HTTPS (Let's Encrypt)

```bash
sudo apt install certbot python3-certbot-apache
sudo certbot --apache -d seo.yourdomain.com
```

---

## Project Structure

```
app/
├── page.tsx                  # The whole UI (client component)
├── layout.tsx, globals.css
├── components/               # Report sections, PDF report, history, comparison
│   ├── types.ts              # Re-exports the result types from lib/audit/types.ts
│   ├── utils.ts              # CSV export, URL list parsing
│   └── historyStore.ts       # Audit history in IndexedDB
└── api/
    ├── audit/route.ts        # POST: audit one URL or pasted HTML (used by the UI)
    ├── sitemap/route.ts      # POST: list the URLs of a sitemap (used by the UI)
    ├── share/route.ts        # POST/GET: signed share links
    ├── crawl/route.ts        # POST: crawl up to 50 pages of a site (API only)
    └── pagespeed/route.ts    # POST: Lighthouse lab data + real-user Core Web Vitals (API only)
lib/
├── audit/
│   ├── runAudit.ts           # Entry point: parses the HTML and runs the analyzers
│   ├── analyzers/            # One file per area: technical, content, links, images, ...
│   ├── issues.ts             # Turns analyzer output into issues with severity and fix
│   ├── passed.ts             # Checks that passed
│   ├── score.ts              # Score from issues and passed checks
│   ├── shared.ts             # Helpers shared by the analyzers
│   └── types.ts              # Result types, used by the API and the UI
├── checks/                   # robots.txt parser, language detection, readability, CMS patterns
├── fetch/                    # Safe HTTP client, sitemap loader, link/SSL/redirect checks, crawler
└── security/                 # SSRF guard, rate limit, body limits, result signatures
tests/                        # Vitest: fixture pages and unit tests
```

### Adding a check

1. Collect the data in the matching file in `lib/audit/analyzers/` and add the field to its type in `lib/audit/types.ts`.
2. Raise the issue in `lib/audit/issues.ts`. Give it a fixed `id`: the ignore list stores it.
3. Add a "passed" line in `lib/audit/passed.ts` if the check can pass.
4. Add a test page or case under `tests/`.

---

## API Usage

### POST /api/audit

```bash
# Audit by URL
curl -X POST http://localhost:3000/api/audit \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com"}'

# Audit by raw HTML
curl -X POST http://localhost:3000/api/audit \
  -H "Content-Type: application/json" \
  -d '{"html": "<!DOCTYPE html>..."}'
```

---

## Useful Commands

```bash
pm2 status
pm2 logs seo-audit
pm2 restart seo-audit
pm2 stop seo-audit
```

---

## Troubleshooting

### "Cannot find module 'jsdom'"
```bash
npm ci
```

### Port 3000 is in use
```bash
# Change port in package.json
"start": "next start -p 3001"
```

### Apache proxy not working
```bash
sudo a2enmod proxy proxy_http
sudo systemctl restart apache2
```

---

## License

MIT
