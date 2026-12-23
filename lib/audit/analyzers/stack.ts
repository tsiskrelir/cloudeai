// lib/audit/analyzers/stack.ts
// Technology fingerprints (server language, CMS plugins and themes, JS libraries) and social signals.
import type { IncomingHttpHeaders } from 'http';
import type { TechStack, SocialSignals } from '../types';

type Ev = { name: string; evidence: string };

const PHP_CMS = ['WordPress', 'Joomla', 'Drupal', 'Magento', 'PrestaShop', 'OpenCart', 'Bitrix', '1C-Bitrix', 'TYPO3', 'MODX', 'Craft CMS', 'Laravel', 'WooCommerce', 'Concrete CMS', 'Grav', 'October CMS', 'Kirby'];
const NODE_FW = ['Next.js', 'Nuxt', 'Gatsby', 'Remix', 'Astro', 'SvelteKit', 'Ghost', 'Express'];
const HOSTED = ['Wix', 'Squarespace', 'Webflow', 'Tilda', 'Shopify', 'Weebly', 'Framer', 'HubSpot', 'Blogger', 'Duda', 'Jimdo'];

/** Pretty names for common WordPress plugin slugs. */
const WP_PLUGINS: Record<string, string> = {
  'wordpress-seo': 'Yoast SEO', 'seo-by-rank-math': 'Rank Math SEO', 'all-in-one-seo-pack': 'All in One SEO', 'elementor': 'Elementor', 'elementor-pro': 'Elementor Pro',
  'woocommerce': 'WooCommerce', 'contact-form-7': 'Contact Form 7', 'wpforms-lite': 'WPForms', 'gravityforms': 'Gravity Forms', 'wp-rocket': 'WP Rocket', 'litespeed-cache': 'LiteSpeed Cache',
  'w3-total-cache': 'W3 Total Cache', 'wp-super-cache': 'WP Super Cache', 'autoptimize': 'Autoptimize', 'sitepress-multilingual-cms': 'WPML', 'polylang': 'Polylang', 'gtranslate': 'GTranslate',
  'translatepress-multilingual': 'TranslatePress', 'jetpack': 'Jetpack', 'akismet': 'Akismet', 'revslider': 'Slider Revolution', 'js_composer': 'WPBakery Page Builder', 'cookie-law-info': 'CookieYes',
  'complianz-gdpr': 'Complianz', 'wordfence': 'Wordfence', 'wp-smushit': 'Smush', 'ewww-image-optimizer': 'EWWW Image Optimizer', 'shortpixel-image-optimiser': 'ShortPixel', 'google-site-kit': 'Site Kit by Google',
  'google-analytics-for-wordpress': 'MonsterInsights', 'duracelltomi-google-tag-manager': 'GTM4WP', 'essential-addons-for-elementor-lite': 'Essential Addons for Elementor', 'header-footer-elementor': 'Elementor Header & Footer',
  'premium-addons-for-elementor': 'Premium Addons for Elementor', 'beaver-builder-lite-version': 'Beaver Builder', 'divi-builder': 'Divi Builder', 'wp-optimize': 'WP-Optimize', 'redirection': 'Redirection',
  'mailchimp-for-wp': 'Mailchimp for WP', 'tablepress': 'TablePress', 'ninja-forms': 'Ninja Forms', 'fluentform': 'Fluent Forms', 'perfmatters': 'Perfmatters', 'flying-press': 'FlyingPress',
  'astra-sites': 'Starter Templates', 'ultimate-addons-for-gutenberg': 'Spectra', 'kadence-blocks': 'Kadence Blocks', 'generateblocks': 'GenerateBlocks', 'bbpress': 'bbPress', 'buddypress': 'BuddyPress',
  'the-events-calendar': 'The Events Calendar', 'wp-google-maps': 'WP Go Maps', 'instagram-feed': 'Smash Balloon Instagram Feed', 'custom-facebook-feed': 'Smash Balloon Facebook Feed', 'loco-translate': 'Loco Translate',
  'fusion-builder': 'Avada Builder', 'fusion-core': 'Avada Core', 'easy-table-of-contents': 'Easy Table of Contents', 'elementskit-lite': 'ElementsKit Lite',
  'simple-share-buttons-adder': 'Simple Share Buttons Adder', 'wp-statistics': 'WP Statistics', 'breadcrumb-navxt': 'Breadcrumb NavXT', 'wp-pagenavi': 'WP-PageNavi', 'safe-svg': 'Safe SVG', 'svg-support': 'SVG Support',
  'cookie-notice': 'Cookie Notice', 'real-cookie-banner': 'Real Cookie Banner', 'borlabs-cookie': 'Borlabs Cookie', 'wp-fastest-cache': 'WP Fastest Cache', 'sg-cachepress': 'SiteGround Optimizer', 'hostinger': 'Hostinger Tools',
};

/**
 * Shopify apps, from the scripts they load. Theme app extensions are also read
 * from their cdn.shopify.com/extensions/<id>/<app-handle>-<n>/ path.
 */
const SHOPIFY_APPS: { name: string; re: RegExp }[] = [
  { name: 'Klaviyo', re: /static\.klaviyo\.com|klaviyo\.js/i },
  { name: 'Judge.me Reviews', re: /judge\.me\b|judgeme/i },
  { name: 'Yotpo', re: /yotpo\.com/i },
  { name: 'Loox Reviews', re: /loox\.io/i },
  { name: 'Stamped Reviews', re: /stamped\.io/i },
  { name: 'Okendo Reviews', re: /okendo\.io/i },
  { name: 'Shopify Product Reviews', re: /productreviews\.shopifycdn\.com/i },
  { name: 'Privy', re: /privy\.com/i },
  { name: 'Omnisend', re: /omnisnippet|omnisend\.com/i },
  { name: 'Smile.io Rewards', re: /js\.smile\.io|sweettooth\.io/i },
  { name: 'Recharge Subscriptions', re: /rechargecdn\.com|rechargepayments\.com/i },
  { name: 'Bold Commerce', re: /boldapps\.net|boldcommerce\.com/i },
  { name: 'PageFly', re: /pagefly/i },
  { name: 'GemPages', re: /gempages/i },
  { name: 'Shogun Page Builder', re: /getshogun\.com|shogun-frontend/i },
  { name: 'Rebuy', re: /rebuyengine\.com/i },
  { name: 'Gorgias Chat', re: /gorgias\.chat|gorgias\.io/i },
  { name: 'Tidio Chat', re: /code\.tidio\.co/i },
  { name: 'Shopify Inbox', re: /shopify_chat|shopify-chat/i },
  { name: 'Shop Pay', re: /shopifycloud\/shop-js|shop\.app\/pay/i },
  { name: 'Afterpay', re: /afterpay\.com|afterpay-/i },
  { name: 'Klarna', re: /klarna(?:services|cdn)?\.(?:com|net)|js\.klarna\.com/i },
  { name: 'Searchanise Search', re: /searchanise/i },
  { name: 'Boost Product Filter & Search', re: /boostcommerce|bc-sf-filter/i },
  { name: 'Weglot Translate', re: /cdn\.weglot\.com/i },
  { name: 'Langify', re: /langify/i },
  { name: 'Vitals', re: /vitals\.app|appsolve\.io/i },
  { name: 'Instafeed', re: /instafeed\.nfcube\.com/i },
  { name: 'Hextom', re: /hextom\.com/i },
  { name: 'Avada SEO', re: /avada-seo|seo\.avada\.io/i },
  { name: 'TinyIMG SEO', re: /tiny-?img/i },
  { name: 'SEO Manager (venntov)', re: /venntov/i },
  { name: 'Plug in SEO', re: /pluginseo/i },
  { name: 'Smart SEO', re: /smartseo|sherpas-design/i },
  { name: 'Tapcart', re: /tapcart/i },
  { name: 'Lucky Orange', re: /luckyorange/i },
  { name: 'Hotjar', re: /static\.hotjar\.com/i },
];

/** Next.js features and packages visible in the page. */
const NEXT_FEATURES: { name: string; slug: string; re: RegExp }[] = [
  { name: 'App Router (React Server Components)', slug: 'app-router', re: /self\.__next_f\.push|\/_next\/static\/chunks\/app\//i },
  { name: 'Pages Router', slug: 'pages-router', re: /id="__NEXT_DATA__"|\/_next\/static\/chunks\/pages\//i },
  { name: 'next/image (image optimisation)', slug: 'next-image', re: /\/_next\/image\?url=/i },
  { name: 'next/font', slug: 'next-font', re: /\/_next\/static\/media\/[^"']+\.woff2|__className_[a-f0-9]{5,}|__variable_[a-f0-9]{5,}/i },
  { name: 'Static export or ISR data (getStaticProps)', slug: 'static-data', re: /"isFallback"\s*:|"gsp"\s*:\s*true/i },
  { name: 'Server-side rendering (getServerSideProps)', slug: 'ssr-data', re: /"gssp"\s*:\s*true/i },
  { name: 'Vercel Web Analytics', slug: 'vercel-analytics', re: /\/_vercel\/insights\/script\.js|va\.vercel-scripts\.com/i },
  { name: 'Vercel Speed Insights', slug: 'vercel-speed-insights', re: /\/_vercel\/speed-insights\/script\.js/i },
  { name: 'Partytown', slug: 'partytown', re: /~partytown|partytown/i },
  { name: 'NextAuth.js / Auth.js', slug: 'next-auth', re: /\/api\/auth\/(?:signin|session|csrf)|next-auth/i },
  { name: 'Clerk', slug: 'clerk', re: /clerk\.(?:browser\.)?js|__clerk|clerk\.accounts\.dev/i },
  { name: 'Sentry', slug: 'sentry', re: /sentry-cdn\.com|@sentry\/|sentry\.io\/api/i },
  { name: 'next-intl / i18n routing', slug: 'next-intl', re: /next-intl|NEXT_LOCALE/i },
  { name: 'Sanity CMS', slug: 'sanity', re: /cdn\.sanity\.io/i },
  { name: 'Contentful CMS', slug: 'contentful', re: /images\.ctfassets\.net|ctfassets\.net/i },
  { name: 'Storyblok CMS', slug: 'storyblok', re: /a\.storyblok\.com/i },
  { name: 'Prismic CMS', slug: 'prismic', re: /images\.prismic\.io|prismic\.io/i },
  { name: 'DatoCMS', slug: 'datocms', re: /datocms-assets\.com/i },
  { name: 'Builder.io', slug: 'builder-io', re: /cdn\.builder\.io/i },
  { name: 'Headless WordPress', slug: 'headless-wordpress', re: /\/wp-content\/uploads\/|\/wp-json\//i },
  { name: 'Shopify (headless storefront)', slug: 'shopify-storefront', re: /cdn\.shopify\.com/i },
];

/** JS/CSS libraries recognised by their file names; version from the file name or ?ver=. */
const LIBRARIES: { name: string; re: RegExp }[] = [
  { name: 'jQuery', re: /\/jquery(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.slim)?(?:\.min)?\.js(?:\?ver=([\d.]+))?/i },
  { name: 'jQuery Migrate', re: /\/jquery-migrate(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js(?:\?ver=([\d.]+))?/i },
  { name: 'jQuery UI', re: /\/jquery-ui(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js/i },
  { name: 'Bootstrap', re: /\/bootstrap(?:[.-](\d+\.\d+(?:\.\d+)?))?(?:\.bundle)?(?:\.min)?\.(?:js|css)/i },
  { name: 'Font Awesome', re: /font-?awesome[^"']*?(?:[/@-](\d+\.\d+(?:\.\d+)?))?/i },
  { name: 'Swiper', re: /\/swiper(?:-bundle)?(?:[.@-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.(?:js|css)/i },
  { name: 'Slick', re: /\/slick(?:\.min)?\.(?:js|css)/i },
  { name: 'Owl Carousel', re: /owl\.carousel(?:\.min)?\.(?:js|css)/i },
  { name: 'GSAP', re: /\/gsap(?:[@/-](\d+\.\d+(?:\.\d+)?))?[^"']*?(?:\.min)?\.js/i },
  { name: 'Lodash', re: /\/lodash(?:[.@-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js/i },
  { name: 'Moment.js', re: /\/moment(?:[.@-](\d+\.\d+(?:\.\d+)?))?(?:\.min)?\.js/i },
  { name: 'Alpine.js', re: /alpinejs(?:@(\d+\.\d+(?:\.\d+)?))?/i },
  { name: 'Vue', re: /\/vue(?:@(\d+\.\d+(?:\.\d+)?))?[^"']*?(?:\.min)?\.js/i },
  { name: 'React', re: /\/react(?:-dom)?(?:@(\d+\.\d+(?:\.\d+)?))?[^"']*?\.production\.min\.js/i },
  { name: 'Three.js', re: /\/three(?:@(\d+\.\d+(?:\.\d+)?))?(?:\.module)?(?:\.min)?\.js/i },
  { name: 'Select2', re: /\/select2(?:\.full)?(?:\.min)?\.(?:js|css)/i },
  { name: 'Lightbox / Fancybox', re: /\/(?:lightbox|fancybox|glightbox|magnific-popup)[^"']*?\.(?:js|css)/i },
  { name: 'AOS (animate on scroll)', re: /\/aos(?:@[\d.]+)?\/dist\/aos|\/aos(?:\.min)?\.js/i },
  { name: 'Tailwind CSS (CDN)', re: /cdn\.tailwindcss\.com/i },
  { name: 'Google Fonts', re: /fonts\.(?:googleapis|gstatic)\.com/i },
  { name: 'Adobe Fonts', re: /use\.typekit\.net/i },
  { name: 'reCAPTCHA', re: /google\.com\/recaptcha|recaptcha\/api\.js/i },
  { name: 'hCaptcha', re: /hcaptcha\.com\/1\/api\.js/i },
  { name: 'Cloudflare Turnstile', re: /challenges\.cloudflare\.com\/turnstile/i },
];

const SHARE_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'Facebook', re: /facebook\.com\/(?:sharer|share\.php|dialog\/share)/i },
  { name: 'X/Twitter', re: /(?:twitter|x)\.com\/(?:intent\/(?:tweet|post)|share)/i },
  { name: 'LinkedIn', re: /linkedin\.com\/(?:shareArticle|sharing\/share-offsite)/i },
  { name: 'Pinterest', re: /pinterest\.[a-z.]+\/pin\/create/i },
  { name: 'WhatsApp', re: /(?:api\.whatsapp\.com\/send|wa\.me\/\?text=|whatsapp:\/\/send)/i },
  { name: 'Telegram', re: /t\.me\/share/i },
  { name: 'Reddit', re: /reddit\.com\/submit/i },
  { name: 'Email', re: /^mailto:\?(?:subject|body)=/i },
  { name: 'VK', re: /vk\.com\/share\.php/i },
];

const WIDGETS: { name: string; re: RegExp }[] = [
  { name: 'AddToAny', re: /static\.addtoany\.com|a2a_kit/i },
  { name: 'ShareThis', re: /sharethis\.com/i },
  { name: 'AddThis', re: /addthis\.com/i },
  { name: 'Shareaholic', re: /shareaholic/i },
  { name: 'Social Warfare', re: /social-warfare|swp_social_panel/i },
  { name: 'Novashare', re: /novashare/i },
];

const PROFILE_PATTERNS: { name: string; re: RegExp; handle?: RegExp }[] = [
  { name: 'Facebook', re: /^https?:\/\/(?:[a-z]+\.)?(?:facebook|fb)\.com\/(?!sharer|share|dialog|plugins|tr\b|events\/?$)[^?#]+/i, handle: /(?:facebook|fb)\.com\/(?:pg\/)?([^/?#]+)/i },
  { name: 'X/Twitter', re: /^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/(?!intent|share|home|hashtag)[A-Za-z0-9_]+\/?$/i, handle: /(?:twitter|x)\.com\/([A-Za-z0-9_]+)/i },
  { name: 'Instagram', re: /^https?:\/\/(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore)[^/?#]+/i, handle: /instagram\.com\/([^/?#]+)/i },
  { name: 'LinkedIn', re: /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/(?:company|in|school|showcase)\/[^?#]+/i, handle: /linkedin\.com\/(?:company|in|school|showcase)\/([^/?#]+)/i },
  { name: 'YouTube', re: /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:@|c\/|channel\/|user\/)[^?#]+/i, handle: /youtube\.com\/(@[^/?#]+|(?:c|channel|user)\/[^/?#]+)/i },
  { name: 'TikTok', re: /^https?:\/\/(?:www\.)?tiktok\.com\/@[^?#]+/i, handle: /tiktok\.com\/(@[^/?#]+)/i },
  { name: 'Pinterest', re: /^https?:\/\/(?:[a-z]+\.)?pinterest\.[a-z.]+\/(?!pin\/)[^/?#]+\/?$/i, handle: /pinterest\.[a-z.]+\/([^/?#]+)/i },
  { name: 'Telegram', re: /^https?:\/\/(?:t\.me|telegram\.me)\/(?!share)[^/?#]+/i, handle: /(?:t|telegram)\.me\/([^/?#]+)/i },
  { name: 'WhatsApp', re: /^https?:\/\/(?:wa\.me\/\d+|api\.whatsapp\.com\/send\?phone=)/i },
  { name: 'Threads', re: /^https?:\/\/(?:www\.)?threads\.(?:net|com)\/@[^?#]+/i, handle: /threads\.(?:net|com)\/(@[^/?#]+)/i },
  { name: 'Bluesky', re: /^https?:\/\/bsky\.app\/profile\/[^?#]+/i, handle: /profile\/([^/?#]+)/i },
  { name: 'GitHub', re: /^https?:\/\/(?:www\.)?github\.com\/[^/?#]+\/?$/i, handle: /github\.com\/([^/?#]+)/i },
  { name: 'VK', re: /^https?:\/\/(?:www\.|m\.)?vk\.com\/(?!share)[^/?#]+/i, handle: /vk\.com\/([^/?#]+)/i },
  { name: 'Tripadvisor', re: /^https?:\/\/(?:www\.)?tripadvisor\.[a-z.]+\/[A-Za-z_]+-[^?#]+/i },
  { name: 'Google Business', re: /^https?:\/\/(?:maps\.app\.goo\.gl|g\.page|(?:www\.)?google\.[a-z.]+\/maps\/place)\//i },
  { name: 'Yelp', re: /^https?:\/\/(?:www\.)?yelp\.[a-z.]+\/biz\//i },
  { name: 'Medium', re: /^https?:\/\/(?:[a-z0-9-]+\.)?medium\.com\/?@?[^?#]*$/i },
];

function versionFrom(url: string): string | undefined {
  return url.match(/[?&]ver(?:sion)?=(\d+(?:\.\d+){1,3})/i)?.[1];
}

function maxVersion(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b; if (!b) return a;
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? a : b; }
  return a;
}

export function analyzeStack(doc: Document, html: string, headers: IncomingHttpHeaders | undefined, platform: { cms: string[]; frameworks: string[] }, finalUrl: string): TechStack {
  const h = (k: string) => { const v = headers?.[k]; return Array.isArray(v) ? v.join(', ') : v ? String(v) : ''; };
  const languages: Ev[] = [];
  const addLang = (name: string, evidence: string) => { if (!languages.some((l) => l.name === name)) languages.push({ name, evidence }); };

  const poweredBy = h('x-powered-by') || null;
  const server = h('server') || null;
  if (poweredBy) {
    const m = poweredBy.match(/PHP\/?([\d.]+)?/i);
    if (m) addLang(`PHP${m[1] ? ` ${m[1]}` : ''}`, `X-Powered-By: ${poweredBy}`);
    if (/ASP\.NET/i.test(poweredBy)) addLang('C# / ASP.NET', `X-Powered-By: ${poweredBy}`);
    if (/Express|Next\.js|Nuxt|Node/i.test(poweredBy)) addLang('JavaScript (Node.js)', `X-Powered-By: ${poweredBy}`);
    if (/Servlet|JSP|Tomcat|JBoss|WildFly/i.test(poweredBy)) addLang('Java', `X-Powered-By: ${poweredBy}`);
    if (/Phusion|Passenger|Rails/i.test(poweredBy)) addLang('Ruby', `X-Powered-By: ${poweredBy}`);
  }
  if (h('x-aspnet-version') || h('x-aspnetmvc-version')) addLang('C# / ASP.NET', 'X-AspNet-Version header');
  if (/PHP\/([\d.]+)/i.test(server || '')) addLang(`PHP ${server!.match(/PHP\/([\d.]+)/i)![1]}`, `Server: ${server}`);
  if (/gunicorn|uvicorn|Werkzeug|WSGIServer|Python/i.test(server || '')) addLang('Python', `Server: ${server}`);
  if (/Kestrel|Microsoft-IIS/i.test(server || '')) addLang('C# / ASP.NET', `Server: ${server}`);
  if (/Jetty|Tomcat|GlassFish/i.test(server || '')) addLang('Java', `Server: ${server}`);

  const cookies = h('set-cookie');
  const cookieLang: [RegExp, string, string][] = [
    [/\bPHPSESSID=/i, 'PHP', 'PHPSESSID cookie'], [/\blaravel_session=/i, 'PHP (Laravel)', 'laravel_session cookie'], [/\bci_session=/i, 'PHP (CodeIgniter)', 'ci_session cookie'],
    [/\bJSESSIONID=/i, 'Java', 'JSESSIONID cookie'], [/\bASP\.NET_SessionId=|\.AspNetCore\./i, 'C# / ASP.NET', 'ASP.NET session cookie'],
    [/\bcsrftoken=.*|\bdjango/i, 'Python (Django)', 'Django csrftoken cookie'], [/\b_[a-z0-9_]+_session=.*;|_rails/i, 'Ruby (Rails)', 'Rails session cookie'],
    [/\bconnect\.sid=/i, 'JavaScript (Node.js)', 'connect.sid cookie'], [/\bwp-wpml_|wordpress_/i, 'PHP', 'WordPress cookie'],
  ];
  for (const [re, name, ev] of cookieLang) if (re.test(cookies)) addLang(name, ev);

  const cms = [...platform.cms];
  const generator = doc.querySelector('meta[name="generator" i]')?.getAttribute('content')?.trim() || null;
  if (generator) {
    const g = generator.split(/[;,]/)[0].trim();
    if (!cms.some((c) => g.toLowerCase().startsWith(c.toLowerCase()))) cms.push(g);
  }
  for (const c of cms) {
    if (PHP_CMS.some((p) => c.toLowerCase().startsWith(p.toLowerCase())) && !languages.some((l) => l.name.startsWith('PHP'))) addLang('PHP', `${c} runs on PHP`);
  }
  for (const f of [...cms, ...platform.frameworks]) {
    if (NODE_FW.some((n) => f.toLowerCase().startsWith(n.toLowerCase()))) addLang('JavaScript (Node.js)', `${f} is a JavaScript framework`);
    if (/^Django/i.test(f)) addLang('Python (Django)', f);
    if (/^(Ruby on )?Rails/i.test(f)) addLang('Ruby (Rails)', f);
  }
  const hosted = cms.find((c) => HOSTED.some((x) => c.toLowerCase().startsWith(x.toLowerCase())));

  // Server-side file extensions in the site's own links.
  let host = ''; try { host = new URL(finalUrl).host; } catch { /* ignore */ }
  const ownHrefs = Array.from(doc.querySelectorAll('a[href], form[action]')).map((e) => e.getAttribute('href') || e.getAttribute('action') || '').filter((x) => { try { return new URL(x, finalUrl).host === host; } catch { return false; } });
  const ext: [RegExp, string][] = [[/\.php(\?|$|#)/i, 'PHP'], [/\.aspx?(\?|$|#)/i, 'C# / ASP.NET'], [/\.jspx?(\?|$|#)/i, 'Java'], [/\.cfm(\?|$|#)/i, 'ColdFusion'], [/\.(?:pl|cgi)(\?|$|#)/i, 'Perl / CGI']];
  for (const [re, name] of ext) { const hit = ownHrefs.find((x) => re.test(x)); if (hit && !languages.some((l) => l.name.startsWith(name.split(' ')[0]))) addLang(name, `Links to ${hit.slice(0, 60)}`); }

  // Plugins, themes and modules from asset paths.
  const assets = [
    ...Array.from(doc.querySelectorAll('script[src], link[href], img[src], source[srcset]')).map((e) => e.getAttribute('src') || e.getAttribute('href') || e.getAttribute('srcset') || ''),
    ...(html.match(/\/wp-content\/(?:plugins|themes)\/[^"'\s)]+/g) || []),
  ];
  const plugins = new Map<string, TechStack['plugins'][number]>();
  const add = (kind: TechStack['plugins'][number]['kind'], platformName: string, slug: string, name: string, url?: string) => {
    const key = `${kind}:${slug}`;
    const v = url ? versionFrom(url) : undefined;
    const prev = plugins.get(key);
    plugins.set(key, { kind, platform: platformName, slug, name, version: maxVersion(prev?.version, v) });
  };
  for (const a of assets) {
    let m = a.match(/\/wp-content\/plugins\/([a-z0-9_-]+)\//i); if (m) add('plugin', 'WordPress', m[1].toLowerCase(), WP_PLUGINS[m[1].toLowerCase()] || m[1], a);
    m = a.match(/\/wp-content\/mu-plugins\/([a-z0-9_-]+)/i); if (m) add('plugin', 'WordPress', m[1].toLowerCase(), `${m[1]} (must-use)`);
    m = a.match(/\/wp-content\/themes\/([a-z0-9_-]+)\//i); if (m) add('theme', 'WordPress', m[1].toLowerCase(), m[1], a);
    m = a.match(/\/components\/com_([a-z0-9_]+)\//i); if (m) add('extension', 'Joomla', `com_${m[1]}`, `com_${m[1]}`);
    m = a.match(/\/modules\/mod_([a-z0-9_]+)\//i); if (m) add('extension', 'Joomla', `mod_${m[1]}`, `mod_${m[1]}`);
    m = a.match(/\/templates\/([a-z0-9_-]+)\/(?:css|js|images)\//i); if (m && /joomla/i.test(cms.join(' '))) add('theme', 'Joomla', m[1], m[1]);
    m = a.match(/\/modules\/(?:contrib|custom)\/([a-z0-9_]+)\//i); if (m) add('module', 'Drupal', m[1], m[1]);
    m = a.match(/\/themes\/(?:contrib|custom)\/([a-z0-9_]+)\//i); if (m) add('theme', 'Drupal', m[1], m[1]);
  }
  // SEO plugins announce themselves in HTML comments.
  if (/optimized with the Yoast SEO/i.test(html)) add('plugin', 'WordPress', 'wordpress-seo', 'Yoast SEO', html.match(/Yoast SEO(?: Premium)? plugin v([\d.]+)/i)?.[1] ? `?ver=${html.match(/Yoast SEO(?: Premium)? plugin v([\d.]+)/i)![1]}` : undefined);
  if (/Rank Math (?:WordPress )?SEO plugin/i.test(html)) add('plugin', 'WordPress', 'seo-by-rank-math', 'Rank Math SEO');
  if (/All in One SEO(?: Pro)? \(AIOSEO\)/i.test(html)) add('plugin', 'WordPress', 'all-in-one-seo-pack', 'All in One SEO');
  const shopifyTheme = html.match(/Shopify\.theme\s*=\s*\{[^}]*"name"\s*:\s*"([^"]+)"/)?.[1];
  if (shopifyTheme) add('theme', 'Shopify', shopifyTheme.toLowerCase(), shopifyTheme);

  // Shopify apps: only on a Shopify store, from the scripts and app extensions it loads.
  const isShopify = /cdn\.shopify\.com|Shopify\.theme|\.myshopify\.com/i.test(html) || cms.some((c) => /shopify/i.test(c));
  if (isShopify) {
    // Apps are often listed JSON-escaped (https:\/\/static.klaviyo.com\/...) in Shopify's asyncLoad list.
    const unescaped = html.replace(/\\\//g, '/');
    const scriptText = [...assets, ...(unescaped.match(/https?:\/\/[^"'\s)<>\\]+/g) || [])].join('\n');
    for (const app of SHOPIFY_APPS) if (app.re.test(scriptText)) add('app', 'Shopify', app.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), app.name);
    // Theme app extensions name the app in their path.
    for (const m of unescaped.matchAll(/cdn\.shopify\.com\/extensions\/[a-z0-9-]+\/([a-z0-9-]+?)-\d+\/assets\//gi)) {
      const handle = m[1].toLowerCase();
      if (![...plugins.values()].some((p) => p.kind === 'app' && handle.includes(p.slug.split('-')[0]))) add('app', 'Shopify', handle, handle.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
    }
  }

  // Next.js: router, built-in features and the packages and services the page shows.
  const isNext = /\/_next\/static\/|__NEXT_DATA__|self\.__next_f/i.test(html) || /next\.js/i.test(String(headers?.['x-powered-by'] ?? ''));
  if (isNext) {
    for (const f of NEXT_FEATURES) {
      if (f.slug === 'shopify-storefront' && isShopify && !/\/_next\//.test(html)) continue;
      if (f.re.test(html)) add('module', 'Next.js', f.slug, f.name);
    }
    const buildId = html.match(/"buildId"\s*:\s*"([^"]+)"/)?.[1];
    if (buildId && plugins.has('module:pages-router')) plugins.get('module:pages-router')!.evidence = `build ${buildId}`;
  }

  const libraries = new Map<string, string | undefined>();
  for (const a of assets) for (const lib of LIBRARIES) {
    const m = a.match(lib.re);
    // ?ver= on bundled copies is often the plugin's version; trust it only for WordPress core's jQuery.
    if (m) libraries.set(lib.name, maxVersion(libraries.get(lib.name), m[1] || m[2] || (/\/wp-includes\//.test(a) ? versionFrom(a) : undefined)));
  }

  return {
    languages,
    server,
    poweredBy,
    generator,
    cms,
    hostedPlatform: hosted || null,
    plugins: [...plugins.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'plugin' ? -1 : 1)),
    libraries: [...libraries.entries()].map(([name, version]) => ({ name, ...(version ? { version } : {}) })),
  };
}

function collectSameAs(doc: Document): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (k === 'sameAs') (Array.isArray(x) ? x : [x]).forEach((s) => typeof s === 'string' && out.add(s.trim()));
        else walk(x);
      }
    }
  };
  doc.querySelectorAll('script[type="application/ld+json" i]').forEach((s) => { try { walk(JSON.parse(s.textContent || '')); } catch { /* invalid JSON-LD is reported elsewhere */ } });
  return [...out];
}

const normProfile = (u: string): string => u.toLowerCase().replace(/^https?:\/\/(www\.|m\.|mobile\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^x\.com/, 'twitter.com');

export function analyzeSocialSignals(doc: Document, html: string, social: { og: { title: string | null; description: string | null; image: string | null }; twitter: { card: string | null; site: string | null } }): SocialSignals {
  const hrefs = Array.from(doc.querySelectorAll('a[href]')).map((a) => (a.getAttribute('href') || '').trim());
  const profiles = new Map<string, SocialSignals['profiles'][number]>();
  for (const href of hrefs) {
    for (const p of PROFILE_PATTERNS) {
      if (!p.re.test(href)) continue;
      const key = normProfile(href);
      const raw = p.handle ? href.match(p.handle)?.[1] : undefined;
      // A malformed escape (bad%) must not abort the audit: keep the handle as written.
      let handle = raw;
      if (raw) { try { handle = decodeURIComponent(raw); } catch { /* keep raw */ } }
      if (![...profiles.values()].some((x) => normProfile(x.url) === key)) profiles.set(key, { platform: p.name, url: href, ...(handle ? { handle } : {}) });
      break;
    }
  }
  const shareButtons = SHARE_PATTERNS.filter((s) => hrefs.some((h) => s.re.test(h)) || (s.name !== 'Email' && s.re.test(html))).map((s) => s.name);
  const shareWidgets = WIDGETS.filter((w) => w.re.test(html)).map((w) => w.name);
  const embeds = [
    /youtube(?:-nocookie)?\.com\/embed\//i.test(html) && 'YouTube video', /instagram\.com\/embed\.js|class="instagram-media"/i.test(html) && 'Instagram post',
    /platform\.twitter\.com\/widgets\.js|class="twitter-tweet"/i.test(html) && 'X/Twitter post', /connect\.facebook\.net\/[^"']*\/sdk\.js|class="fb-(page|post|like)"/i.test(html) && 'Facebook plugin',
    /tiktok\.com\/embed/i.test(html) && 'TikTok video', /player\.vimeo\.com/i.test(html) && 'Vimeo video',
  ].filter((x): x is string => !!x);
  const sameAs = collectSameAs(doc);
  const sameSet = new Set(sameAs.map(normProfile));
  const notInSameAs = [...profiles.values()].filter((p) => !['WhatsApp', 'Google Business'].includes(p.platform) && !sameSet.has(normProfile(p.url))).map((p) => p.url);
  const ogReady = !!(social.og.title && social.og.description && social.og.image);
  return { profiles: [...profiles.values()], shareButtons, shareWidgets, embeds, sameAs, notInSameAs, ogReady, twitterCard: social.twitter.card, twitterSite: social.twitter.site };
}
