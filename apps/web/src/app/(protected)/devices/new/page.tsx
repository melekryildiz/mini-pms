import { redirect } from 'next/navigation';
import { DeviceEditor } from '@/components/resources/device-editor';
import { requireUser } from '@/lib/auth/require-user';
import { can } from '@/lib/permissions';

export default async function DeviceCreatePage() {
  const user = await requireUser();
  if (!can(user.roles, 'resource:create')) redirect('/devices');

  return <DeviceEditor />;
}
