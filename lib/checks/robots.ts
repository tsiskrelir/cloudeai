// lib/checks/robots.ts
//
// robots.txt parser following RFC 9309 (the standard Google implements):
// - a group is one or more consecutive User-agent lines followed by rules
// - a crawler uses the group with the most specific matching user agent,
//   and falls back to "*"
// - the longest matching rule wins; on a tie, Allow wins
// - "*" matches any sequence, "$" anchors the end of the URL
// - comments (#) and unknown lines are ignored

export interface RobotsRule {
  type: 'allow' | 'disallow';
  path: string;
}

export interface RobotsGroup {
  userAgents: string[];
  rules: RobotsRule[];
  crawlDelay?: number;
}

export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
  errors: string[];
  warnings: string[];
}

// Misspellings Google's parser accepts (github.com/google/robotstxt). Other
// crawlers may not, so they are reported as warnings.
const TYPOS: Record<string, 'user-agent' | 'disallow' | 'sitemap'> = {
  useragent: 'user-agent', 'user agent': 'user-agent',
  dissallow: 'disallow', dissalow: 'disallow', disalow: 'disallow', diasllow: 'disallow', disallaw: 'disallow',
  'site-map': 'sitemap',
};

// Directives other crawlers or services define. Google ignores them; they are not errors.
const OTHER_DIRECTIVES: Record<string, string> = {
  'content-signal': 'Content-Signal (Cloudflare\'s AI usage preferences): a statement of preference, not access control; Google ignores it',
  'clean-param': 'Clean-param is read by Yandex only',
  'request-rate': 'Request-rate is not supported by Google',
  'visit-time': 'Visit-time is not supported by Google',
  'crawl-delay': '',
};

/** Google reads the first 500 KiB of robots.txt and ignores the rest. */
export const ROBOTS_MAX_BYTES = 500 * 1024;

export function parseRobotsTxt(content: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  let current: RobotsGroup | null = null;
  let lastWasUserAgent = false;

  const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) return;

    const colon = line.indexOf(':');
    let directive: string;
    let value: string;
    if (colon === -1) {
      // Google accepts "Disallow /path" (whitespace instead of the colon).
      const m = line.match(/^([A-Za-z-]+(?: agent)?)\s+(\S.*)$/i);
      if (!m) {
        errors.push(`Line ${lineNumber}: Invalid syntax - missing colon`);
        return;
      }
      directive = m[1].toLowerCase();
      value = m[2].trim();
      warnings.push(`Line ${lineNumber}: Missing colon after "${m[1]}" (Google accepts it, other crawlers may not)`);
    } else {
      directive = line.slice(0, colon).trim().toLowerCase();
      value = line.slice(colon + 1).trim();
    }
    if (TYPOS[directive]) {
      warnings.push(`Line ${lineNumber}: "${directive}" is a misspelling of ${TYPOS[directive]} (Google accepts it, other crawlers may not)`);
      directive = TYPOS[directive];
    }

    switch (directive) {
      case 'user-agent': {
        // The product token is the leading run of letters, "_" and "-" ("Googlebot/2.1" -> "googlebot").
        const agent = value === '*' || !value ? '*' : (value.match(/^[A-Za-z_-]+/)?.[0] ?? value).toLowerCase();
        if (!value) warnings.push(`Line ${lineNumber}: Empty User-agent value, treating as *`);
        if (current && lastWasUserAgent) {
          current.userAgents.push(agent);
        } else {
          current = { userAgents: [agent], rules: [] };
          groups.push(current);
        }
        lastWasUserAgent = true;
        return;
      }
      case 'allow':
      case 'disallow':
        lastWasUserAgent = false;
        if (!current) {
          errors.push(`Line ${lineNumber}: ${directive === 'allow' ? 'Allow' : 'Disallow'} without User-agent (ignored)`);
          return;
        }
        // An empty Disallow means "allow everything" and adds no rule.
        if (!value) return;
        if (!/^[/*]/.test(value)) warnings.push(`Line ${lineNumber}: Path "${value}" should start with / or *`);
        current.rules.push({ type: directive, path: value.startsWith('/') || value.startsWith('*') ? value : `/${value}` });
        return;
      case 'crawl-delay': {
        lastWasUserAgent = false;
        const delay = parseFloat(value);
        if (!current) return;
        if (Number.isNaN(delay) || delay < 0) warnings.push(`Line ${lineNumber}: Invalid Crawl-delay value: ${value}`);
        else {
          current.crawlDelay = delay;
          if (delay > 10) warnings.push(`Line ${lineNumber}: Crawl-delay of ${delay}s (Google ignores Crawl-delay; other crawlers may slow down a lot)`);
        }
        return;
      }
      case 'sitemap':
        // Sitemap lines do not belong to a group and don't end one.
        if (/^https?:\/\//i.test(value)) sitemaps.push(value);
        else errors.push(`Line ${lineNumber}: Sitemap must be an absolute URL`);
        return;
      case 'host':
        lastWasUserAgent = false;
        warnings.push(`Line ${lineNumber}: Host directive is not part of the standard and ignored by Google`);
        return;
      case 'noindex':
      case 'nofollow':
        lastWasUserAgent = false;
        warnings.push(`Line ${lineNumber}: ${directive === 'noindex' ? 'Noindex' : 'Nofollow'} in robots.txt has been ignored by Google since 2019; use the robots meta tag or X-Robots-Tag`);
        return;
      default:
        lastWasUserAgent = false;
        if (directive in OTHER_DIRECTIVES) return;
        warnings.push(`Line ${lineNumber}: Unknown directive "${directive}"`);
    }
  });

  return { groups, sitemaps, errors, warnings };
}

/** Notes on recognised non-Google directives, for display. */
export function otherDirectiveNotes(content: string): string[] {
  const found = new Set<string>();
  for (const line of content.split(/\r\n|\r|\n/)) {
    const d = line.replace(/#.*$/, '').split(':')[0].trim().toLowerCase();
    if (OTHER_DIRECTIVES[d]) found.add(OTHER_DIRECTIVES[d]);
  }
  return [...found];
}

/**
 * The group a crawler obeys: the one whose user-agent equals its product
 * token (case-insensitive); Googlebot-Image, -Video and -News fall back to
 * Googlebot's group; otherwise "*". All groups with that token are merged,
 * as RFC 9309 requires. A group named "Google" does not apply to Googlebot.
 */
export function rulesFor(robots: ParsedRobots, userAgent: string): RobotsRule[] {
  const token = (userAgent.match(/^[A-Za-z_-]+/)?.[0] ?? userAgent).toLowerCase();
  const has = (ua: string) => robots.groups.some((g) => g.userAgents.includes(ua));
  const chosen = has(token) ? token : token.startsWith('googlebot-') && has('googlebot') ? 'googlebot' : '*';
  return robots.groups.filter((g) => g.userAgents.includes(chosen)).flatMap((g) => g.rules);
}

function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = (anchored ? pattern.slice(0, -1) : pattern)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Normalise percent-encoding so "/%C3%BCber" and "/über" compare equal. */
function normalizePath(p: string): string {
  try {
    return encodeURI(decodeURI(p));
  } catch {
    return p;
  }
}

/**
 * Is this path (pathname + search) allowed for the crawler?
 * The longest matching rule wins; on a tie, Allow wins.
 */
export function isAllowed(robots: ParsedRobots, pathWithQuery: string, userAgent = 'Googlebot'): boolean {
  // robots.txt itself is always fetchable.
  if (pathWithQuery === '/robots.txt') return true;
  const rules = rulesFor(robots, userAgent);
  const target = normalizePath(pathWithQuery || '/');
  let winner: RobotsRule | null = null;
  for (const rule of rules) {
    if (!patternToRegExp(normalizePath(rule.path)).test(target)) continue;
    if (
      !winner ||
      rule.path.length > winner.path.length ||
      (rule.path.length === winner.path.length && rule.type === 'allow')
    ) {
      winner = rule;
    }
  }
  return !winner || winner.type === 'allow';
}

/** True if the crawler may not fetch anything at all (e.g. "Disallow: /"). */
export function blocksEverything(robots: ParsedRobots, userAgent = 'Googlebot'): boolean {
  return !isAllowed(robots, '/', userAgent) && !isAllowed(robots, '/any-page', userAgent);
}
