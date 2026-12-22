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
import type { RenderedAudit, VerificationCheck } from '../audit/types';
import { SNAPSHOT_SOURCE, snapshotFromHtml, compareSnapshots } from './snapshot';
import { startSafeProxy } from './safeProxy';

// Google's smartphone crawler renders at this width.
const VIEWPORT = { width: 412, height: 823, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const USER_AGENT = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36';
const NAV_TIMEOUT = 20_000;

async function launchBrowser(proxyPort: number): Promise<Browser> {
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

/** What the rendered page tells about mobile use. Runs in the browser. */
const MOBILE_SOURCE = `
  var vw = window.innerWidth;
  var dw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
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
  // Without a fitting viewport the browser widens the layout to the content and zooms out,
  // so the window grows instead of the page overflowing it.
  var device = screen.width;
  // The outermost elements that stick out on the right, to show where to look.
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
  return { viewportWidth: device, documentWidth: Math.max(dw, vw), horizontalOverflow: Math.max(dw, vw) > device + 2, overflowElements: wide, viewportMeta: meta ? meta.getAttribute('content') : null, smallTapTargets: small, smallText: smallText, smallTextShare: allChars ? Math.round(smallChars / allChars * 100) : 0, tapTargetExamples: examples };
`;

function renderCheck(r: RenderedAudit): VerificationCheck {
  const label = 'Rendered mobile layout and visual accessibility';
  if (r.error || !r.rendered) return { id: 'mobile-render', label, status: 'not-tested', evidence: r.error || 'The page could not be rendered.' };
  const high = (r.differences || []).filter((d) => d.impact === 'high');
  const medium = (r.differences || []).filter((d) => d.impact === 'medium');
  const m = r.mobile;
  const problems = [
    ...(m?.horizontalOverflow ? [`page is ${m.documentWidth}px wide on a ${m.viewportWidth}px screen (sideways scrolling or zoomed out)${m.overflowElements?.length ? `; widest: ${m.overflowElements.join(', ')}` : ''}`] : []),
    ...(m && !m.viewportMeta ? ['no viewport meta tag, so phones show the desktop layout zoomed out'] : []),
    ...high.map((d) => d.label.toLowerCase() + ' depends on JavaScript'),
  ];
  const warnings = [
    ...(r.jsErrors?.length ? [`${r.jsErrors.length} script error${r.jsErrors.length > 1 ? 's' : ''} while loading`] : []),
    ...(m && m.smallTapTargets > 3 ? [`${m.smallTapTargets} tap targets under 24px and too close to the next one`] : []),
    ...(m && m.smallTextShare > 25 ? [`${m.smallTextShare}% of the text is smaller than 12px`] : []),
    ...medium.map((d) => d.label.toLowerCase() + ' changes after JavaScript'),
  ];
  const found = [...problems, ...warnings].join('; ');
  const status = problems.length ? 'failed' : warnings.length ? 'warning' : 'passed';
  return { id: 'mobile-render', label, status, evidence: `Rendered in Chromium at ${VIEWPORT.width}px. ${found ? found[0].toUpperCase() + found.slice(1) + '.' : 'No layout overflow; content, links and head tags match the HTML.'}` };
}

export async function renderPage(url: string): Promise<RenderedAudit> {
  const started = Date.now();
  const out: RenderedAudit = { url, fetchedAt: new Date().toISOString() };
  const proxy = await startSafeProxy();
  let browser: Browser | null = null;
  try {
    browser = await launchBrowser(proxy.port);
    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);
    await page.setUserAgent(USER_AGENT);
    const jsErrors: string[] = [];
    const failedUrls: string[] = [];
    page.on('pageerror', (e) => { if (jsErrors.length < 10) jsErrors.push(String((e as Error)?.message || e).slice(0, 200)); });
    page.on('requestfailed', (req) => { if (failedUrls.length < 20 && !/ERR_ABORTED|BLOCKED_BY_CLIENT/.test(req.failure()?.errorText || '')) failedUrls.push(`${req.url().slice(0, 150)} (${req.failure()?.errorText || 'failed'})`); });
    // Video and audio say nothing about SEO and only cost time.
    await page.setRequestInterception(true);
    page.on('request', (req: HTTPRequest) => {
      if (!/^(https?|data|blob):/.test(req.url()) || req.resourceType() === 'media') void req.abort();
      else void req.continue();
    });

    let response = null;
    try {
      response = await page.goto(url, { waitUntil: 'networkidle2', timeout: NAV_TIMEOUT });
    } catch (e) {
      // A page that keeps polling never goes idle; use what has loaded.
      if (!/timeout/i.test(String((e as Error)?.message))) throw e;
    }
    await new Promise((r) => setTimeout(r, 800));

    out.status = response?.status() ?? null;
    out.finalUrl = page.url();
    const rawHtml = response ? await response.text().catch(() => '') : '';
    out.rendered = await page.evaluate(`(function (document, pageUrl) { ${SNAPSHOT_SOURCE} })(document, ${JSON.stringify(out.finalUrl)})`) as RenderedAudit['rendered'];
    out.raw = rawHtml ? snapshotFromHtml(rawHtml, out.finalUrl) : undefined;
    out.differences = out.raw && out.rendered ? compareSnapshots(out.raw, out.rendered) : [];
    out.mobile = await page.evaluate(`(function () { ${MOBILE_SOURCE} })()`) as RenderedAudit['mobile'];
    const shot = await page.screenshot({ type: 'jpeg', quality: 45, encoding: 'base64' });
    out.screenshot = `data:image/jpeg;base64,${shot}`;
    out.jsErrors = jsErrors;
    out.failedRequests = failedUrls;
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
