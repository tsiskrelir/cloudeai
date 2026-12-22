import { describe, expect, it } from 'vitest';
import { reportFilename } from '../app/components/utils';

const timestamp = '2026-12-22T08:15:00.000Z';

describe('report filenames', () => {
  it('uses the audited website and audit date for each export format', () => {
    for (const format of ['json', 'csv', 'html', 'pdf'] as const) {
      expect(reportFilename({ url: 'https://example.com/', timestamp }, format))
        .toBe(`example.com - SEO report-2026-12-22.${format}`);
    }
  });

  it('distinguishes paths while omitting secrets in URL queries and fragments', () => {
    expect(reportFilename({ url: 'https://www.example.com/en/services/?token=secret#section', timestamp }, 'pdf'))
      .toBe('www.example.com-en-services - SEO report-2026-12-22.pdf');
  });

  it('retains non-Latin paths and bounds long filenames', () => {
    expect(reportFilename({ url: 'https://example.com/ქართული/', timestamp }, 'csv'))
      .toBe('example.com-ქართული - SEO report-2026-12-22.csv');
    const filename = reportFilename({ url: 'https://example.com/' + 'ქ'.repeat(300), timestamp }, 'pdf');
    expect(new TextEncoder().encode(filename).length).toBeLessThan(255);
  });

  it('handles pasted HTML without a URL', () => {
    expect(reportFilename({ url: 'pasted-html', timestamp }, 'html'))
      .toBe('pasted-html - SEO report-2026-12-22.html');
  });
});
