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
    if (colon === -1) {
      errors.push(`Line ${lineNumber}: Invalid syntax - missing colon`);
      return;
    }
    const directive = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    switch (directive) {
      case 'user-agent': {
        const agent = (value || '*').toLowerCase();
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
          errors.push(`Line ${lineNumber}: ${directive === 'allow' ? 'Allow' : 'Disallow'} without User-agent`);
          return;
        }
        // An empty Disallow means "allow everything" and adds no rule.
        if (value) current.rules.push({ type: directive, path: value });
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
      default:
        lastWasUserAgent = false;
        warnings.push(`Line ${lineNumber}: Unknown directive "${directive}"`);
    }
  });

  return { groups, sitemaps, errors, warnings };
}

/**
 * Rules for a crawler: from the group whose user-agent token is the longest
 * case-insensitive prefix match of the crawler's product token, else "*".
 * All groups with that same token are merged, as RFC 9309 requires.
 */
export function rulesFor(robots: ParsedRobots, userAgent: string): RobotsRule[] {
  const token = userAgent.toLowerCase();
  let best = '';
  for (const g of robots.groups) {
    for (const ua of g.userAgents) {
      if (ua !== '*' && token.startsWith(ua) && ua.length > best.length) best = ua;
    }
  }
  const chosen = best || '*';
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
