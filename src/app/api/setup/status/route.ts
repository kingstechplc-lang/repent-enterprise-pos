// First-run setup status — public but reveals nothing sensitive.
import { route } from '@/lib/api';
import { db } from '@/lib/db';

export const GET = route({ public: true }, async () => {
  const userCount = await db.user.count();
  const org = await db.organization.findFirst();
  return { needsSetup: userCount === 0, orgName: org?.name ?? null };
});
