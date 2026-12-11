import { ReactiveAnalysis } from '@/components/monitoring/reactive-analysis';
import { requireUser } from '@/lib/auth/require-user';

export default async function ReactiveAnalysisPage() {
  // Oturumu sunucuda doğrula. Ekrana butonları göstermek için roller yeterli.
  const user = await requireUser();

  return <ReactiveAnalysis roles={user.roles} />;
}