// lib/report/pdf.ts
//
// Prints a project report to PDF in headless Chromium (the same browser as the
// rendered-page checks: @sparticuz/chromium on Vercel, CHROMIUM_EXECUTABLE_PATH
// locally). The report HTML is self-contained, so the page runs no script and
// every network request is refused: nothing is fetched while printing.
import { launchBrowser } from '../render/renderPage';

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export async function reportPdf(html: string, footer: string): Promise<Uint8Array> {
  // Port 9 (discard): nothing listens, so even a request that slipped past the
  // interception below could not leave the machine.
  const browser = await launchBrowser(9);
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith('data:') ? r.continue() : r.abort()));
    await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
    await page.emulateMediaType('print');
    return await page.pdf({
      format: 'A4', printBackground: true, preferCSSPageSize: false,
      margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="font:8px system-ui,sans-serif;color:#5B6383;width:100%;padding:0 12mm;display:flex;justify-content:space-between"><span>${esc(footer)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
      timeout: 40_000,
    });
  } finally {
    await browser.close().catch(() => {});
  }
}
