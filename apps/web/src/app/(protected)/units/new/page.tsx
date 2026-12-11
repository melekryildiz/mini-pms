import { redirect } from 'next/navigation';
import { UnitCreate } from '@/components/resources/unit-create';
import { requireUser } from '@/lib/auth/require-user';
import { can } from '@/lib/permissions';

export default async function UnitCreatePage() {
  const user = await requireUser();
  if (!can(user.roles, 'resource:create')) redirect('/units');

  return <UnitCreate />;
}
