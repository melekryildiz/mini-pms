import { redirect } from 'next/navigation';
import { UnitEdit } from '@/components/resources/unit-edit';
import { requireUser } from '@/lib/auth/require-user';
import { can } from '@/lib/permissions';

export default async function UnitEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [user, { id }] = await Promise.all([requireUser(), params]);
  if (!can(user.roles, 'resource:update')) redirect('/units');

  return <UnitEdit id={id} />;
}
