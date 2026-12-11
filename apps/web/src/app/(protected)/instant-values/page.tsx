import { InstantMonitoring } from '@/components/monitoring/instant-monitoring';

export default async function InstantValuesPage({
  searchParams,
}: {
  searchParams: Promise<{ unitId?: string }>;
}) {
  const { unitId } = await searchParams;
  const initialUnitId =
    typeof unitId === 'string' && /^[1-9]\d{0,18}$/.test(unitId)
      ? unitId
      : null;
  return (
    <InstantMonitoring key={initialUnitId} initialUnitId={initialUnitId} />
  );
}
