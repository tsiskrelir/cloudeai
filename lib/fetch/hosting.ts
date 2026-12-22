// lib/fetch/hosting.ts
//
// Where a site is hosted: its addresses, the network that owns them (RDAP,
// the registries' own lookup service), the CDN or platform that answers
// (from response headers), the server software, and the DNS provider (name
// servers). Behind a CDN the addresses are the CDN's, not the origin server's.
import dns from 'dns';
import type { IncomingHttpHeaders } from 'http';
import { requestUrl } from './request';
import { isPublicIp } from '../security/netguard';

export interface HostingInfo {
  host: string;
  ipv4: string[];
  ipv6: string[];
  /** Owner of the first address's network, from RDAP. */
  network: { name: string | null; organization: string | null; country: string | null; range: string | null; registry: string | null } | null;
  reverseDns: string | null;
  /** CDN, proxy or platform that answered, recognised from response headers. */
  edge: { name: string; evidence: string }[];
  /** Hosting provider, when recognised (from headers, RDAP or name servers). */
  provider: string | null;
  server: string | null;
  poweredBy: string | null;
  nameServers: string[];
  /** DNS provider, when recognised from the name servers. */
  dnsProvider: string | null;
  /** True when a CDN or proxy sits in front, so the addresses are not the origin server's. */
  behindProxy: boolean;
  notes: string[];
}

type H = IncomingHttpHeaders | Record<string, string | string[] | undefined>;
const hv = (h: H, k: string) => { const v = h[k]; return Array.isArray(v) ? v.join(', ') : v ?? ''; };

// [name, test, is a proxy in front of the origin]
const EDGES: [string, (h: H) => string | null, boolean][] = [
  ['Cloudflare', (h) => (hv(h, 'cf-ray') ? 'cf-ray header' : /cloudflare/i.test(hv(h, 'server')) ? 'Server: cloudflare' : null), true],
  ['Vercel', (h) => (hv(h, 'x-vercel-id') ? 'x-vercel-id header' : /^vercel/i.test(hv(h, 'server')) ? 'Server: Vercel' : null), false],
  ['Netlify', (h) => (hv(h, 'x-nf-request-id') ? 'x-nf-request-id header' : /netlify/i.test(hv(h, 'server')) ? 'Server: Netlify' : null), false],
  ['Amazon CloudFront', (h) => (hv(h, 'x-amz-cf-id') ? 'x-amz-cf-id header' : /cloudfront/i.test(hv(h, 'via')) ? 'Via: CloudFront' : null), true],
  ['Fastly', (h) => (hv(h, 'x-fastly-request-id') ? 'x-fastly-request-id header' : /fastly/i.test(hv(h, 'x-served-by') + hv(h, 'via')) ? 'x-served-by / Via' : null), true],
  ['Akamai', (h) => (/akamai/i.test(hv(h, 'server')) ? `Server: ${hv(h, 'server')}` : hv(h, 'x-akamai-transformed') || hv(h, 'akamai-grn') ? 'Akamai header' : null), true],
  ['Azure Front Door', (h) => (hv(h, 'x-azure-ref') ? 'x-azure-ref header' : null), true],
  ['Google Cloud', (h) => (/^(Google Frontend|gws|ESF)$/i.test(hv(h, 'server')) ? `Server: ${hv(h, 'server')}` : null), false],
  ['Bunny CDN', (h) => (/bunnycdn/i.test(hv(h, 'server')) ? 'Server: BunnyCDN' : null), true],
  ['Sucuri', (h) => (hv(h, 'x-sucuri-id') ? 'x-sucuri-id header' : null), true],
  ['Imperva', (h) => (hv(h, 'x-iinfo') || /incapsula/i.test(hv(h, 'x-cdn')) ? 'Imperva header' : null), true],
  ['Hostinger CDN', (h) => (/^hcdn$/i.test(hv(h, 'server')) || hv(h, 'x-hcdn-request-id') ? 'Server: hcdn' : null), true],
  ['GitHub Pages', (h) => (/github\.com/i.test(hv(h, 'server')) ? 'Server: GitHub.com' : null), false],
  ['Shopify', (h) => (hv(h, 'x-shopid') || hv(h, 'x-shopify-stage') ? 'Shopify header' : null), false],
  ['Wix', (h) => (hv(h, 'x-wix-request-id') ? 'x-wix-request-id header' : null), false],
  ['Squarespace', (h) => (/squarespace/i.test(hv(h, 'server')) ? 'Server: Squarespace' : null), false],
  ['WP Engine', (h) => (hv(h, 'wpe-backend') || hv(h, 'x-wpe-request-id') ? 'WP Engine header' : null), false],
  ['Kinsta', (h) => (hv(h, 'x-kinsta-cache') ? 'x-kinsta-cache header' : null), false],
];

// Header values some hosts set to name themselves.
const PLATFORM_HEADERS: [RegExp, string][] = [[/hostinger/i, 'Hostinger'], [/siteground/i, 'SiteGround'], [/ionos/i, 'IONOS'], [/strato/i, 'STRATO']];

// Network or organisation names from RDAP, and name server domains, mapped to a provider.
const PROVIDERS: [RegExp, string][] = [
  [/hostinger|dns-parking\.com/i, 'Hostinger'], [/all-?inkl|neue medien m(ue|ü)nnich|kasserver/i, 'ALL-INKL.COM'], [/hetzner/i, 'Hetzner'], [/ovh/i, 'OVHcloud'],
  [/ionos|1&1|oneandone|1and1/i, 'IONOS'], [/strato/i, 'STRATO'], [/netcup/i, 'netcup'], [/contabo/i, 'Contabo'], [/digitalocean/i, 'DigitalOcean'],
  [/linode|akamai connected/i, 'Akamai (Linode)'], [/amazon|aws|amzn/i, 'Amazon Web Services'], [/google/i, 'Google Cloud'], [/microsoft|azure/i, 'Microsoft Azure'],
  [/cloudflare/i, 'Cloudflare'], [/vercel/i, 'Vercel'], [/netlify/i, 'Netlify'], [/fastly/i, 'Fastly'], [/siteground/i, 'SiteGround'], [/godaddy|secureserver/i, 'GoDaddy'],
  [/bluehost|unified layer|newfold/i, 'Newfold (Bluehost)'], [/namecheap/i, 'Namecheap'], [/wpengine|wp engine/i, 'WP Engine'], [/kinsta/i, 'Kinsta'], [/automattic/i, 'Automattic (WordPress.com)'],
  [/squarespace/i, 'Squarespace'], [/wix/i, 'Wix'], [/shopify/i, 'Shopify'], [/vultr|choopa/i, 'Vultr'], [/scaleway|online s\.a\.s/i, 'Scaleway'], [/timeweb/i, 'Timeweb'], [/beget/i, 'Beget'], [/reg\.ru/i, 'REG.RU'],
];
const providerOf = (...texts: (string | null | undefined)[]) => {
  const t = texts.filter(Boolean).join(' ');
  return PROVIDERS.find(([re]) => re.test(t))?.[1] ?? null;
};

/** The parts of an RDAP IP network answer that say who runs it. */
export function parseRdap(json: unknown): HostingInfo['network'] {
  if (!json || typeof json !== 'object') return null;
  const j = json as Record<string, unknown>;
  let organization: string | null = null;
  const visit = (entities: unknown, depth: number) => {
    if (!Array.isArray(entities) || depth > 3 || organization) return;
    for (const e of entities as Record<string, unknown>[]) {
      const roles = Array.isArray(e.roles) ? (e.roles as string[]) : [];
      const card = Array.isArray(e.vcardArray) ? (e.vcardArray[1] as unknown[][]) : [];
      const fn = card?.find((p) => Array.isArray(p) && p[0] === 'fn')?.[3];
      const kind = card?.find((p) => Array.isArray(p) && p[0] === 'kind')?.[3];
      // The registrant organisation, not a person or a maintainer handle.
      if (roles.includes('registrant') && typeof fn === 'string' && kind !== 'individual' && !/-mnt$/i.test(fn) && !/^company [0-9a-z]{12,}$/i.test(fn)) { organization = fn; return; }
      visit(e.entities, depth + 1);
    }
  };
  visit(j.entities, 0);
  const start = typeof j.startAddress === 'string' ? j.startAddress : null;
  const end = typeof j.endAddress === 'string' ? j.endAddress : null;
  const port43 = typeof j.port43 === 'string' ? j.port43 : '';
  return {
    name: typeof j.name === 'string' ? j.name : null,
    organization,
    country: typeof j.country === 'string' ? j.country : null,
    range: start && end ? `${start} – ${end}` : null,
    registry: /ripe/i.test(port43) ? 'RIPE NCC' : /arin/i.test(port43) ? 'ARIN' : /apnic/i.test(port43) ? 'APNIC' : /lacnic/i.test(port43) ? 'LACNIC' : /afrinic/i.test(port43) ? 'AFRINIC' : null,
  };
}

/** CDN, proxy and platform recognised from response headers. */
export function edgeFromHeaders(headers: H): { edge: HostingInfo['edge']; behindProxy: boolean; platform: string | null } {
  const edge: HostingInfo['edge'] = [];
  let behindProxy = false;
  for (const [name, test, proxy] of EDGES) {
    const evidence = test(headers);
    if (evidence) { edge.push({ name, evidence }); behindProxy ||= proxy; }
  }
  const platformHeader = `${hv(headers, 'platform')} ${hv(headers, 'x-powered-by')} ${hv(headers, 'x-hosted-by')} ${hv(headers, 'server')}`;
  const platform = PLATFORM_HEADERS.find(([re]) => re.test(platformHeader))?.[1] ?? null;
  return { edge, behindProxy, platform };
}

const cache = new Map<string, { at: number; value: HostingInfo['network'] }>();

async function rdapLookup(ip: string): Promise<HostingInfo['network']> {
  const hit = cache.get(ip);
  if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return hit.value;
  // rdap.org redirects to the registry that holds the address (RIPE, ARIN, ...).
  const res = await requestUrl({ url: `https://rdap.org/ip/${encodeURIComponent(ip)}`, timeout: 9000, readBody: true, maxBodySize: 512 * 1024, headers: { Accept: 'application/rdap+json' } });
  if (res.status !== 200 || !res.body) return null;
  const value = parseRdap(JSON.parse(res.body));
  if (cache.size > 500) cache.clear();
  cache.set(ip, { at: Date.now(), value });
  return value;
}

// NS lookup over HTTPS, for resolvers that refuse NS queries.
async function nsOverHttps(zone: string): Promise<string[]> {
  const res = await requestUrl({ url: `https://dns.google/resolve?name=${encodeURIComponent(zone)}&type=NS`, timeout: 5000, readBody: true, maxBodySize: 64 * 1024 });
  if (res.status !== 200 || !res.body) return [];
  const answer = (JSON.parse(res.body) as { Answer?: { type: number; data: string }[] }).Answer ?? [];
  return answer.filter((a) => a.type === 2).map((a) => a.data.replace(/\.$/, ''));
}

async function nameServers(host: string): Promise<string[]> {
  // The zone is usually the registrable domain: try the host, then its parents (not the TLD).
  const labels = host.split('.');
  for (let i = 0; i < Math.min(labels.length - 1, 3); i++) {
    const zone = labels.slice(i).join('.');
    let ns = await dns.promises.resolveNs(zone).catch(() => [] as string[]);
    if (!ns.length) ns = await nsOverHttps(zone).catch(() => []);
    if (ns.length) return ns.map((n) => n.toLowerCase()).sort();
  }
  return [];
}

export async function getHostingInfo(url: string, headers: H): Promise<HostingInfo> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const [v4, v6, ns] = await Promise.all([
    dns.promises.resolve4(host).catch(() => [] as string[]),
    dns.promises.resolve6(host).catch(() => [] as string[]),
    nameServers(host),
  ]);
  const first = [...v4, ...v6].find((a) => isPublicIp(a)) ?? null;
  const [network, reverse] = await Promise.all([
    first ? rdapLookup(first).catch(() => rdapLookup(first)).catch(() => null) : Promise.resolve(null),
    first ? dns.promises.reverse(first).then((r) => r[0] ?? null).catch(() => null) : Promise.resolve(null),
  ]);
  const { edge, behindProxy, platform } = edgeFromHeaders(headers);
  const dnsProvider = providerOf(ns.join(' '));
  const networkProvider = providerOf(network?.name, network?.organization, reverse);
  const notes: string[] = [];
  if (behindProxy) notes.push(`${edge.find((e) => EDGES.find(([n, , p]) => n === e.name && p))?.name ?? 'A CDN'} answers for this site, so the addresses and network are the CDN's; the origin server behind it is not visible from outside.`);
  if (!v6.length && v4.length) notes.push('No IPv6 address (AAAA record). Not a ranking factor; some mobile networks reach IPv6 sites faster.');
  return {
    host,
    ipv4: v4.slice(0, 6),
    ipv6: v6.slice(0, 6),
    network,
    reverseDns: reverse,
    edge,
    // A platform naming itself in headers is the strongest evidence; behind a CDN the network says nothing about the origin.
    provider: platform ?? edge.find((e) => ['Vercel', 'Netlify', 'GitHub Pages', 'Shopify', 'Wix', 'Squarespace', 'WP Engine', 'Kinsta'].includes(e.name))?.name ?? (behindProxy ? null : networkProvider),
    server: hv(headers, 'server') || null,
    poweredBy: hv(headers, 'x-powered-by') || null,
    nameServers: ns.slice(0, 6),
    dnsProvider,
    behindProxy,
    notes,
  };
}
