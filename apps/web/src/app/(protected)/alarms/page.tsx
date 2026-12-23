import { requireUser } from '@/lib/auth/require-user';
import { Alarms } from '@/components/live/operations';
export default async function AlarmsPage() {
  const user = await requireUser();
  return <Alarms operator={user.roles.includes('operator')} />;
}
