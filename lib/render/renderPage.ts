// lib/render/renderPage.ts
//
// Loads a page in headless Chromium with a phone viewport, the way Google's
// smartphone crawler renders it, and compares the result with the HTML the
// server sent. On Vercel the browser comes from @sparticuz/chromium; locally
// set CHROMIUM_EXECUTABLE_PATH to any Chrome or Chromium.
//
// Both packages are ESM-only and loaded with import(), which works where
// require() of ES modules is disabled (Vercel).
import type { Browser, HTTPRequest } from 'puppeteer-core';
import type { AxeSummary, RenderedAudit, RenderSnapshot, VerificationCheck } from '../audit/types';
import { SNAPSHOT_SOURCE, snapshotFromHtml, compareSnapshots, compareMobileDesktop } from './snapshot';
import { startSafeProxy } from './safeProxy';
import { renderedIssues } from '../audit/renderIssues';

// Google's smartphone crawler renders at this width.
const VIEWPORT = { width: 412, height: 823, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';
const NAV_TIMEOUT = 20_000;
// Small Android phones (Galaxy A series): layouts that fit 412px can still overflow here.
const NARROW = { width: 360, height: 740, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
// The desktop version, to compare with the mobile version Google indexes.
const DESKTOP = { width: 1366, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const DESKTOP_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
// Pop-ups often open a moment after the page loads.
const SETTLE_MS = 2500;

export async function launchBrowser(proxyPort: number): Promise<Browser> {
  const { default: puppeteer } = await import('puppeteer-core');
  const common = [
    `--proxy-server=http://127.0.0.1:${proxyPort}`,
    // Nothing may bypass the proxy: no direct connections, no WebRTC UDP.
    '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-features=DnsOverHttps,AsyncDns',
    '--no-first-run',
    '--mute-audio',
  ];
  const local = process.env.CHROMIUM_EXECUTABLE_PATH;
  if (local) return puppeteer.launch({ executablePath: local, headless: 'shell', args: ['--no-sandbox', '--disable-dev-shm-usage', ...common] });
  const { default: chromium } = await import('@sparticuz/chromium');
  return puppeteer.launch({
    executablePath: await chromium.executablePath(),
    headless: 'shell',
    args: await puppeteer.defaultArgs({ args: [...chromium.args, ...common], headless: 'shell' }),
  });
}

/** How wide the page is against the screen, and what sticks out. Runs in the browser. */
const OVERFLOW_SOURCE = `
  function overflow() {
    var vw = window.innerWidth;
    var dw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
    // Without a fitting viewport the browser widens the layout to the content and zooms out,
    // so the window grows instead of the page overflowing it.
    var device = screen.width;
    var wide = [];
    if (Math.max(dw, vw) > device + 2) {
      var all = document.body ? document.body.querySelectorAll('*') : [];
      for (var k = 0; k < all.length && wide.length < 3; k++) {
        var e = all[k], b = e.getBoundingClientRect();
        if (b.right <= device + 2 || !b.width) continue;
        var parent = e.parentElement && e.parentElement.getBoundingClientRect();
        if (parent && parent.right > device + 2 && e.parentElement !== document.body) continue;
        var name = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
        wide.push(name + ' (' + Math.round(b.right) + 'px)');
      }
    }
    return { viewportWidth: device, documentWidth: Math.max(dw, vw), horizontalOverflow: Math.max(dw, vw) > device + 2, overflowElements: wide };
  }
`;

/**
 * Overlays covering the phone screen after load: Google demotes pages whose
 * content is hidden behind pop-ups on arrival from search, except legal ones
 * (cookie consent, age checks) that use a reasonable amount of space.
 */
const INTERSTITIAL_SOURCE = `
  function interstitial() {
    var vw = window.innerWidth, vh = window.innerHeight, area = vw * vh;
    var found = [];
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.1) continue;
      // Only the outermost fixed layer counts.
      var up = el.parentElement, nested = false;
      while (up && up !== document.body) { var ps = getComputedStyle(up).position; if (ps === 'fixed' || ps === 'sticky') { nested = true; break; } up = up.parentElement; }
      if (nested) continue;
      var r = el.getBoundingClientRect();
      var w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)), h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      var cover = w * h / area;
      // Sticky headers and slim banners use a reasonable amount of space.
      if (cover < 0.2) continue;
      var name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
      found.push({ cover: cover, text: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 300), name: name });
    }
    if (!found.length) return null;
    found.sort(function (a, b) { return b.cover - a.cover; });
    var text = found.map(function (f) { return f.text; }).join(' ').trim();
    var kind = /newsletter|subscribe|sign up for|abonnieren|подпис|rabatt|discount|% off|coupon|gutschein|descuento|desconto/i.test(text) ? 'popup'
      : /cookie|consent|gdpr|privacy|datenschutz|einwilligung|privacidad|privacidade|конфиденциальн|согласи|ქუქი|კონფიდენც/i.test(text) ? 'cookie'
      : /(\\b(18|21)\\s*\\+)|age verification|altersprüfung|verify your age|возраст/i.test(text) ? 'legal'
      : /download (our |the )?app|open in (the )?app|get the app|app store|google play|in der app/i.test(text) ? 'app' : 'popup';
    var lock = function (e) { var s = getComputedStyle(e); return s.overflow === 'hidden' || s.overflowY === 'hidden'; };
    return { kind: kind, coverage: Math.round(Math.min(1, found[0].cover) * 100), scrollLocked: lock(document.documentElement) || (document.body ? lock(document.body) : false), text: text.slice(0, 160), elements: found.slice(0, 3).map(function (f) { return f.name; }) };
  }
`;

/** What the rendered page tells about mobile use. Runs in the browser. */
const MOBILE_SOURCE = `
  ${OVERFLOW_SOURCE}
  ${INTERSTITIAL_SOURCE}
  var vw = window.innerWidth;
  var small = 0, examples = [], targets = [];
  document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button]').forEach(function (el) {
    var r = el.getBoundingClientRect();
    // Visually hidden (skip links, sr-only) and off-canvas menus are not tap targets.
    if (r.width <= 2 || r.height <= 2 || r.right <= 0 || r.left >= vw) return;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) === 0) return;
    // Links inside running text are exempt (WCAG 2.5.8).
    if (el.tagName === 'A' && el.closest('p, li, td') && cs.display === 'inline' && (el.parentElement.textContent || '').trim().length > (el.textContent || '').trim().length + 20) return;
    targets.push({ el: el, r: r, x: r.left + r.width / 2, y: r.top + r.height / 2 });
  });
  targets.forEach(function (t, i) {
    if (t.r.width >= 24 && t.r.height >= 24) return;
    // WCAG 2.5.8 spacing exception: an undersized target passes when a 24px circle
    // around its centre stays clear of every other target's circle.
    var crowded = targets.some(function (o, j) { return j !== i && Math.hypot(o.x - t.x, o.y - t.y) < 24; });
    if (!crowded) return;
    small++;
    if (examples.length < 5) examples.push((t.el.textContent || t.el.getAttribute('aria-label') || t.el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 40) + ' (' + Math.round(t.r.width) + 'x' + Math.round(t.r.height) + ')');
  });
  var smallText = 0, smallChars = 0, allChars = 0;
  var walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    var p = walker.currentNode.parentElement;
    var len = (walker.currentNode.textContent || '').trim().length;
    if (!p || !len) continue;
    var s = getComputedStyle(p);
    if (s.display === 'none' || s.visibility === 'hidden' || !p.getBoundingClientRect().width) continue;
    allChars += len;
    if (parseFloat(s.fontSize) < 12) { smallChars += len; smallText++; }
  }
  var meta = document.querySelector('meta[name="viewport" i]');
  var o = overflow();
  return { viewportWidth: o.viewportWidth, documentWidth: o.documentWidth, horizontalOverflow: o.horizontalOverflow, overflowElements: o.overflowElements, viewportMeta: meta ? meta.getAttribute('content') : null, smallTapTargets: small, smallText: smallText, smallTextShare: allChars ? Math.round(smallChars / allChars * 100) : 0, tapTargetExamples: examples, interstitial: interstitial() };
`;

function renderCheck(r: RenderedAudit): VerificationCheck {
  const label = 'Rendered mobile layout and visual accessibility';
  if (r.error || !r.rendered) return { id: 'mobile-render', label, status: 'not-tested', evidence: r.error || 'The page could not be rendered.' };
  // A block page or error page says nothing about the real page.
  if (r.status && r.status >= 400) return { id: 'mobile-render', label, status: 'not-tested', evidence: `The server answered the browser with HTTP ${r.status} (often bot protection), so the rendered page is not the real one.` };
  const high = (r.differences || []).filter((d) => d.impact === 'high');
  const medium = (r.differences || []).filter((d) => d.impact === 'medium');
  const issues = renderedIssues(r);
  const m = r.mobile;
  const problems = [
    ...(m?.horizontalOverflow ? [`page is ${m.documentWidth}px wide on a ${m.viewportWidth}px screen (sideways scrolling or zoomed out)${m.overflowElements?.length ? `; widest: ${m.overflowElements.join(', ')}` : ''}`] : []),
    ...(m && !m.viewportMeta ? ['no viewport meta tag, so phones show the desktop layout zoomed out'] : []),
    ...high.map((d) => d.label.toLowerCase() + ' depends on JavaScript'),
    ...issues.filter((i) => i.status !== 'warning' && i.id !== 'rendered-overflow').map((i) => i.issue.charAt(0).toLowerCase() + i.issue.slice(1)),
  ];
  const warnings = [
    ...(r.jsErrors?.length ? [`${r.jsErrors.length} script error${r.jsErrors.length > 1 ? 's' : ''} while loading`] : []),
    ...issues.filter((i) => i.status === 'warning').map((i) => i.issue.charAt(0).toLowerCase() + i.issue.slice(1)),
    ...medium.map((d) => d.label.toLowerCase() + ' changes after JavaScript'),
  ];
  const found = [...problems, ...warnings].join('; ');
  const status = problems.length ? 'failed' : warnings.length ? 'warning' : 'passed';
  const desktop = r.parity ? ` Compared with the desktop version (${r.parity.serving === 'separate-urls' ? 'separate mobile URL' : r.parity.serving === 'dynamic' ? 'different HTML per device' : 'same HTML, responsive'}).` : r.desktop?.error ? ' Desktop version not compared.' : '';
  return { id: 'mobile-render', label, status, evidence: `Rendered in Chromium at ${VIEWPORT.width}px and ${NARROW.width}px.${desktop} ${found ? found[0].toUpperCase() + found.slice(1) + '.' : `No layout overflow or pop-ups; content, links and head tags match the HTML${r.parity ? ' and the desktop version' : ''}.`}` };
}

type Page = Awaited<ReturnType<Browser['newPage']>>;

/** Video and audio say nothing about SEO and only cost time; the desktop pass needs no pictures or fonts either. */
async function blockHeavy(page: Page, alsoImages: boolean) {
  await page.setRequestInterception(true);
  page.on('request', (req: HTTPRequest) => {
    const type = req.resourceType();
    if (!/^(https?|data|blob):/.test(req.url()) || type === 'media' || (alsoImages && (type === 'image' || type === 'font'))) void req.abort();
    else void req.continue();
  });
}

async function goto(page: Page, url: string) {
  try {
    return await page.goto(url, { waitUntil: 'networkidle2', timeout: NAV_TIMEOUT });
  } catch (e) {
    // A page that keeps polling never goes idle; use what has loaded.
    if (!/timeout/i.test(String((e as Error)?.message))) throw e;
    return null;
  }
}

const snapshotIn = (page: Page, pageUrl: string) =>
  page.evaluate(`(function (document, pageUrl) { ${SNAPSHOT_SOURCE} })(document, ${JSON.stringify(pageUrl)})`) as Promise<RenderSnapshot>;

/** The desktop version of the page: what Google does not index, to compare. */
async function renderDesktop(browser: Browser, url: string): Promise<{ desktop: NonNullable<RenderedAudit['desktop']>; raw?: RenderSnapshot; vary?: string }> {
  try {
    const page = await browser.newPage();
    await page.setViewport(DESKTOP);
    await page.setUserAgent(DESKTOP_USER_AGENT);
    await blockHeavy(page, true);
    const response = await goto(page, url);
    await new Promise((r) => setTimeout(r, 800));
    const finalUrl = page.url();
    const rawHtml = response ? await response.text().catch(() => '') : '';
    return {
      desktop: { finalUrl, status: response?.status() ?? null, snapshot: await snapshotIn(page, finalUrl) },
      raw: rawHtml ? snapshotFromHtml(rawHtml, finalUrl) : undefined,
      vary: response?.headers()['vary'],
    };
  } catch (e) {
    return { desktop: { error: e instanceof Error ? e.message : 'Desktop rendering failed' } };
  }
}

/** Runs axe-core (WCAG 2.0/2.1 A and AA rules) in the loaded page. */
async function runAxe(page: Page): Promise<AxeSummary> {
  const axe = (await import('axe-core')).default as unknown as { source: string; version: string };
  try {
    await page.evaluate(axe.source);
    const r = await page.evaluate(`axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })
      .then(function (r) { return { violations: r.violations.map(function (v) { return { id: v.id, impact: v.impact || null, help: v.help, helpUrl: v.helpUrl, nodes: v.nodes.length, targets: v.nodes.slice(0, 5).map(function (n) { return String(n.target.join(' ')).slice(0, 160); }) }; }), incomplete: r.incomplete.length, passes: r.passes.length }; })`) as Omit<AxeSummary, 'version'>;
    return { version: axe.version, ...r };
  } catch (e) {
    return { version: axe.version, violations: [], incomplete: 0, passes: 0, error: e instanceof Error ? e.message.slice(0, 200) : 'axe-core failed' };
  }
}

export interface RenderOptions {
  /** Run axe-core on the mobile page. */
  axe?: boolean;
  /** Take the small screenshot (default true). */
  screenshot?: boolean;
}

export async function renderPage(url: string, opts: RenderOptions = {}): Promise<RenderedAudit> {
  const started = Date.now();
  const out: RenderedAudit = { url, fetchedAt: new Date().toISOString() };
  const proxy = await startSafeProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(proxy.port);
    // Both versions load side by side; the desktop one never fails the render.
    const desktopRun = renderDesktop(browser, url);
    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);
    await page.setUserAgent(USER_AGENT);
    const jsErrors: string[] = [];
    const failedUrls: string[] = [];
    page.on('pageerror', (e) => { if (jsErrors.length < 10) jsErrors.push(String((e as Error)?.message || e).slice(0, 200)); });
    page.on('requestfailed', (req) => { if (failedUrls.length < 20 && !/ERR_ABORTED|BLOCKED_BY_CLIENT/.test(req.failure()?.errorText || '')) failedUrls.push(`${req.url().slice(0, 150)} (${req.failure()?.errorText || 'failed'})`); });
    await blockHeavy(page, false);

    const response = await goto(page, url);
    const loaded = Date.now();
    await new Promise((r) => setTimeout(r, 800));

    out.status = response?.status() ?? null;
    out.finalUrl = page.url();
    const rawHtml = response ? await response.text().catch(() => '') : '';
    out.rendered = await snapshotIn(page, out.finalUrl);
    out.raw = rawHtml ? snapshotFromHtml(rawHtml, out.finalUrl) : undefined;
    out.differences = out.raw && out.rendered ? compareSnapshots(out.raw, out.rendered) : [];
    // Give delayed pop-ups their moment before measuring the screen.
    await new Promise((r) => setTimeout(r, Math.max(0, SETTLE_MS - (Date.now() - loaded))));
    out.mobile = await page.evaluate(`(function () { ${MOBILE_SOURCE} })()`) as RenderedAudit['mobile'];
    if (opts.screenshot !== false) {
      const shot = await page.screenshot({ type: 'jpeg', quality: 45, encoding: 'base64' });
      out.screenshot = `data:image/jpeg;base64,${shot}`;
    }
    if (opts.axe) out.axe = await runAxe(page);
    // Then the same page on a narrower phone.
    if (out.mobile) {
      await page.setViewport(NARROW);
      await new Promise((r) => setTimeout(r, 400));
      out.mobile.narrow = await page.evaluate(`(function () { ${OVERFLOW_SOURCE} return overflow(); })()`) as NonNullable<RenderedAudit['mobile']>['narrow'];
    }
    out.jsErrors = jsErrors;
    out.failedRequests = failedUrls;

    const d = await desktopRun;
    // A block or error page for the desktop browser says nothing about the desktop version.
    if (d.desktop.status && d.desktop.status >= 400) d.desktop = { finalUrl: d.desktop.finalUrl, status: d.desktop.status, error: `The desktop browser got HTTP ${d.desktop.status} (often bot protection), so the versions were not compared.` };
    out.desktop = d.desktop;
    if (d.desktop.snapshot && out.rendered && d.desktop.finalUrl) {
      out.parity = compareMobileDesktop(out.rendered, d.desktop.snapshot, { mobile: out.finalUrl, desktop: d.desktop.finalUrl }, {
        mobile: out.raw, desktop: d.raw,
        varyUserAgent: /user-agent/i.test(`${response?.headers()['vary'] ?? ''} ${d.vary ?? ''}`),
      });
    }
    out.refusedConnections = proxy.stats.refused;
  } catch (e) {
    out.error = e instanceof Error ? e.message : 'Rendering failed';
  } finally {
    await browser?.close().catch(() => {});
    await proxy.close();
    out.durationMs = Date.now() - started;
  }
  out.check = renderCheck(out);
  return out;
}
