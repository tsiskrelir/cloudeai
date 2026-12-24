// Search Console Performance export (Pages or Queries CSV) for projects without an API connection.
import { idRoute } from '@/lib/auth/route';
import { importSearchConsoleCsv } from '@/lib/integrations/service';
import { ProviderError } from '@/lib/integrations/providerTypes';
import { InputError } from '@/lib/db/projects';

export const runtime = 'nodejs';
export const POST = idRoute('import-csv', 10, async ({ id, user, sql, body }) => {
  if (typeof body.csv !== 'string' || !body.csv) throw new InputError('No file');
  try {
    return await importSearchConsoleCsv(sql, user.id, id, body.csv, { startDate: String(body.startDate ?? ''), endDate: String(body.endDate ?? '') });
  } catch (e) { if (e instanceof ProviderError) throw new InputError(e.message); throw e; }
}, { mutating: true, maxBody: 8 * 1024 * 1024 });
