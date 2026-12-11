import { DevicesManager } from '@/components/resources/devices-manager';
import { requireUser } from '@/lib/auth/require-user';

export default async function DevicesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string | string[] }>;
}) {
  const [user, { saved }] = await Promise.all([requireUser(), searchParams]);
  const successMessage =
    saved === 'created' || saved === 'updated'
      ? 'Başarıyla kaydedildi.'
      : undefined;

  return <DevicesManager roles={user.roles} successMessage={successMessage} />;
}
