// lib/crawl/renderHtml.ts
// JavaScript rendering for the crawler: loads pages in headless Chromium
// (through the same SSRF-safe proxy as /api/render) and returns the DOM
// after scripts ran, in the same record as an HTML fetch.
import type { HTTPRequest, HTTPResponse } from 'puppeteer-core';
import { launchBrowser } from '../render/renderPage';
import { startSafeProxy } from '../render/safeProxy';
import { extractPage } from './extract';
import { headersFor, userAgentFor, engineFor, pool } from './fetchPage';
import type { CrawledPage, FetchConfig, RedirectHop } from './types';

const MOBILE = { width: 412, height: 823, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const DESKTOP = { width: 1366, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
const HTML_KEEP = 1.5 * 1024 * 1024;

export async function renderPages(urls: string[], config: FetchConfig): Promise<CrawledPage[]> {
  const proxy = await startSafeProxy();
  const browser = await launchBrowser(proxy.port);
  const ua = userAgentFor(config);
  const mobile = /Mobile|Android|iPhone/.test(ua);
  try {
    return await pool(urls, 3, async (url) => {
      const started = Date.now();
      const out: CrawledPage = {
        url, finalUrl: url, status: 0, redirects: [], contentType: 'text/html', bytes: 0, ms: 0, isHtml: false, rendered: true,
        noindex: false, nofollowPage: false, canonical: null, title: null, metaDescription: null, h1: [], h2Count: 0,
        lang: null, hreflangCount: 0, wordCount: 0, contentHash: null, minhash: null, blocks: [], links: [], resources: [],
      };
      const page = await browser.newPage();
      try {
        await page.setViewport(mobile ? MOBILE : DESKTOP);
        await page.setUserAgent(ua);
        await page.setRequestInterception(true);
        page.on('request', (req: HTTPRequest) => {
          const type = req.resourceType();
          if (!/^(https?|data|blob):/.test(req.url()) || type === 'media' || type === 'image' || type === 'font') { void req.abort(); return; }
          // Credentials only for the host they were given for (headersFor checks it).
          const extra = headersFor(req.url(), config);
          delete extra['User-Agent'];
          void req.continue(Object.keys(extra).length ? { headers: { ...req.headers(), ...extra } } : undefined);
        });
        // The main document's last response, kept even when waiting for the network times out.
        let mainResponse: HTTPResponse | null = null;
        // Scripts that failed: the rendered page may be missing what they would have added.
        const failedScripts: string[] = [];
        page.on('response', (r: HTTPResponse) => {
          if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) mainResponse = r;
          else if (r.request().resourceType() === 'script' && r.status() >= 400) failedScripts.push(`${r.url()} (HTTP ${r.status()})`);
        });
        page.on('requestfailed', (req: HTTPRequest) => { if (req.resourceType() === 'script') failedScripts.push(`${req.url()} (${req.failure()?.errorText ?? 'failed'})`); });
        let response: HTTPResponse | null = null;
        const notes: string[] = [];
        try {
          response = await page.goto(url, { waitUntil: 'networkidle2', timeout: 20_000 });
        } catch (e) {
          if (!/timeout/i.test(String((e as Error)?.message))) throw e;
          notes.push('The network was still busy after 20 s: the page was read as it was, and the render may be incomplete');
        }
        response ??= mainResponse;
        if (!response) throw new Error('No response for the page within 20 s');
        const chain = response?.request().redirectChain() ?? [];
        out.redirects = chain.map((r): RedirectHop => ({ url: r.url(), status: r.response()?.status() ?? 0 }));
        out.finalUrl = page.url();
        out.status = response?.status() ?? 0;
        const headers = response?.headers() ?? {};
        out.contentType = (headers['content-type'] || 'text/html').split(';')[0].trim();
        out.isHtml = /html/.test(out.contentType);
        if (out.isHtml) {
          // A script that navigates or reloads can destroy the page while it is read: wait and try once more.
          let html: string;
          try { html = await page.content(); } catch {
            await new Promise((r) => setTimeout(r, 1500));
            html = await page.content();
          }
          out.bytes = Buffer.byteLength(html);
          Object.assign(out, extractPage({ url, finalUrl: out.finalUrl, status: out.status, html, headers, engine: engineFor(config) }));
          if (config.includeHtml) out.html = html.length > HTML_KEEP ? html.slice(0, HTML_KEEP) : html;
        }
        if (failedScripts.length) notes.push(`${failedScripts.length} script${failedScripts.length === 1 ? '' : 's'} failed to load: ${failedScripts.slice(0, 5).join(', ')}${failedScripts.length > 5 ? ' …' : ''}`);
        if (notes.length) { out.renderIncomplete = true; out.renderNotes = notes; }
      } catch (e) {
        out.error = e instanceof Error ? e.message : 'Rendering failed';
      } finally {
        out.ms = Date.now() - started;
        await page.close().catch(() => {});
      }
      return out;
    });
  } finally {
    await browser.close().catch(() => {});
    await proxy.close();
  }
}
