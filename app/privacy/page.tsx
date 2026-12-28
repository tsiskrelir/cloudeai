// Privacy policy: what the tool stores, how Google user data is used, and how
// to remove it. Linked from the OAuth consent screen and every page footer.
import type { Metadata } from 'next';
import { BrandMark, BrandWord } from '../components/shell/Brand';

export const metadata: Metadata = { title: 'Privacy policy – SEO Audit Tool', description: 'What the SEO Audit Tool stores, how it uses Google Search Console and Analytics data, and how to delete it.' };
export const dynamic = 'force-dynamic';

const UPDATED = '28 December 2026';
const h2 = 'mt-8 mb-2 text-[20px] font-semibold';

export default function Privacy() {
  const contact = (process.env.CONTACT_EMAIL || '').trim();
  const origin = (process.env.APP_URL || 'https://tools.web-seo.pro').trim().replace(/\/+$/, '');
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="max-w-[860px] mx-auto px-5 pt-6 flex items-center gap-3"><a href="/" className="flex items-center gap-3 no-underline text-ink"><BrandMark /><BrandWord /></a></header>
      <main className="max-w-[860px] mx-auto px-5 py-8 text-[16px] leading-relaxed">
        <h1 className="m-0 font-display text-[32px]">Privacy policy</h1>
        <p className="text-ink-muted">Last updated {UPDATED}. Applies to the SEO Audit Tool at {origin}.</p>

        <h2 className={h2}>Who runs this tool</h2>
        <p>The SEO Audit Tool is operated by web-seo.pro. Questions about privacy or your data: {contact ? <a className="underline" href={`mailto:${contact}`}>{contact}</a> : null}{contact ? ' or ' : ''}<a className="underline" href="https://www.web-seo.pro/en/contact-us/" rel="noopener noreferrer">web-seo.pro/en/contact-us</a>.</p>

        <h2 className={h2}>Using the tool without an account</h2>
        <p>Public audits and crawls work without signing in. The tool fetches the public pages you ask it to check, as a search engine would. It keeps short-lived caches of those public results and, if you create a share link, the shared report. Crawl history you do not save to a project stays in your browser. To measure page speed, the address you audit is sent to Google PageSpeed Insights.</p>

        <h2 className={h2}>Signing in with Google</h2>
        <p>Signing in asks Google only for your basic profile: your Google account ID, e-mail address and name (scopes <code>openid</code>, <code>email</code>, <code>profile</code>). We use them to create your account and to show who is signed in. A session cookie (HttpOnly, Secure) keeps you signed in for up to 30 days, or 7 days without use; you can sign out at any time.</p>

        <h2 className={h2}>Google Search Console and Google Analytics</h2>
        <p>Connecting Search Console or Analytics is optional and separate from signing in. Each asks for <strong>read-only</strong> access to one product (<code>webmasters.readonly</code> or <code>analytics.readonly</code>); the tool cannot change anything in your Google accounts.</p>
        <ul>
          <li><strong>What is read:</strong> the list of Search Console properties (or Analytics properties) your Google account can access; for the property you link to a project, search performance (clicks, impressions, click-through rate and average position by date, page and query), sitemap status, and URL Inspection results for URLs you choose to inspect; for Analytics, sessions, engaged sessions, key events and revenue by date, landing page and channel.</li>
          <li><strong>When:</strong> only when you or a member of your workspace starts an import, a refresh or an inspection. There are no scheduled background imports.</li>
          <li><strong>What for:</strong> to show this data in your project next to the technical audit, so you can prioritise fixes by traffic. It is shown only to members of the workspace the project belongs to.</li>
          <li><strong>How it is protected:</strong> Google’s refresh token is encrypted (AES-256-GCM) before it is stored and never sent to your browser; access tokens are created on the server when needed. Cached results are kept per workspace and connection and never shared between users.</li>
          <li><strong>What we never do:</strong> we do not sell this data, use it for advertising, use it to train AI models, or share it with anyone outside your workspace, except where the law requires it. People at web-seo.pro do not read it unless you ask for help, it is needed for security, or the law requires it.</li>
        </ul>
        <p>The use and transfer of information received from Google APIs to any other app will adhere to the <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>

        <h2 className={h2}>Other providers you connect</h2>
        <p>If you add an API key for Bing Webmaster Tools, DataForSEO or SerpApi, the key is encrypted in the same way and used only for requests you start in your projects.</p>

        <h2 className={h2}>How long data is kept, and how to remove it</h2>
        <ul>
          <li><strong>Disconnect</strong> a Google, Bing or other connection in the project’s Connections section at any time: the grant is revoked at Google, the stored token is deleted and the property is unlinked from your projects.</li>
          <li>You can also remove the tool’s access in your Google account at <a className="underline" href="https://myaccount.google.com/permissions" rel="noopener noreferrer">myaccount.google.com/permissions</a>.</li>
          <li><strong>Delete your account</strong> on the Projects page (Account → Delete my account). This deletes your account, sessions and every workspace only you belong to, with its projects, crawls and imported data, and revokes the Google access you granted. In workspaces shared with others, you are removed and your connections are revoked.</li>
          <li>Otherwise, projects and imported data are kept until you or your workspace delete them.</li>
        </ul>

        <h2 className={h2}>Cookies</h2>
        <p>Only cookies needed for the service: the session cookie, and short-lived cookies (10 minutes) that protect the Google sign-in and connection steps. No advertising or tracking cookies.</p>

        <h2 className={h2}>Changes</h2>
        <p>We will update this page when what we store or how we use it changes, and change the date above.</p>
      </main>
    </div>
  );
}
