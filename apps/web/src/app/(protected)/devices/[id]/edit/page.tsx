import { redirect } from 'next/navigation';
import { DeviceEditor } from '@/components/resources/device-editor';
import { requireUser } from '@/lib/auth/require-user';
import { can } from '@/lib/permissions';

export default async function DeviceEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [user, { id }] = await Promise.all([requireUser(), params]);
  if (!can(user.roles, 'resource:update')) redirect('/devices');

  return <DeviceEditor key={id} id={id} />;
}
