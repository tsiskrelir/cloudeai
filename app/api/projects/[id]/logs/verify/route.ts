// Verifies IP addresses that claim to be Googlebot or bingbot (published IP
// ranges, then reverse and forward DNS). The addresses are checked in memory
// and not stored or logged.
import { idRoute } from '@/lib/auth/route';
import { requireProject } from '@/lib/db/authz';
import { InputError } from '@/lib/db/projects';
import { verifyIps } from '@/lib/logs/verify';

export const runtime = 'nodejs';
export const maxDuration = 60;
const MAX_IPS = 5000;

export const POST = idRoute('logs-verify', 10, async ({ id, user, sql, body }) => {
  await requireProject(sql, user.id, id, 'editor');
  const op = body.operator === 'google' ? 'google' : body.operator === 'bing' ? 'bing' : null;
  if (!op) throw new InputError('operator must be google or bing');
  if (!Array.isArray(body.ips) || body.ips.length > MAX_IPS || body.ips.some((ip) => typeof ip !== 'string' || ip.length > 64)) throw new InputError(`Up to ${MAX_IPS} IP addresses per request`);
  return verifyIps(op, body.ips as string[]);
}, { mutating: true, maxBody: 256 * 1024 });
