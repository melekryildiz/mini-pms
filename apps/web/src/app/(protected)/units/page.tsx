import { UnitsManager } from '@/components/resources/units-manager';
import { requireUser } from '@/lib/auth/require-user';

export default async function UnitsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string | string[] }>;
}) {
  const [user, { saved }] = await Promise.all([requireUser(), searchParams]);
  const successMessage =
    saved === 'created' || saved === 'updated'
      ? 'Başarıyla kaydedildi.'
      : undefined;

  return <UnitsManager roles={user.roles} successMessage={successMessage} />;
}
