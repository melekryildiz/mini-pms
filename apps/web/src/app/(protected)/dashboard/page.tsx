import { LiveStatus } from '@/components/live/realtime';
import { Overview } from '@/components/live/operations';
import Link from 'next/link';

const resourceCards = [
  {
    href: '/reports',
    title: 'Raporlar',
    description: 'PDF ve Excel raporu talep edin veya indirin.',
    icon: 'R',
  },
  {
    href: '/alarms',
    title: 'Alarmlar',
    description: 'Limit aşımlarını ve alarm durumunu izleyin.',
    icon: '!',
  },
  {
    href: '/instant-values',
    title: 'Anlık izleme',
    description: 'Canlı sayaç ölçümlerini görüntüleyin.',
    icon: 'A',
  },
  {
    href: '/units',
    title: 'Birimler',
    description: 'Organizasyon ağacını ve birim durumlarını görüntüleyin.',
    icon: 'B',
  },
  {
    href: '/devices',
    title: 'Cihazlar',
    description: 'Sisteme bağlı sayaç ve cihazları takip edin.',
    icon: 'C',
  },
  {
    href: '/reactive-limits',
    title: 'Reaktif Limitler',
    description: 'Birimler için tanımlanmış limitleri inceleyin.',
    icon: 'R',
  },
] as const;

export default function DashboardPage() {
  return (
    <div className="dashboard">
      <section className="dashboard-hero">
        <div>
          <p className="eyebrow">Genel Bakış</p>
          <h1 className="page-title">Mini PMS'e hoş geldiniz</h1>
          <p className="muted">
            Organizasyon birimlerini, bağlı cihazları ve reaktif limitleri
            güvenli bir çalışma alanından takip edin.
          </p>
        </div>

        <LiveStatus />
      </section>
      <Overview />
      <section aria-labelledby="quick-access-title" className="content-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Hızlı Erişim</p>
            <h2 id="quick-access-title">İzleme alanları</h2>
          </div>
          <span className="read-only-note">Rolünüze uygun görünüm</span>
        </div>

        <div className="resource-grid">
          {resourceCards.map((card) => (
            <Link className="resource-card" href={card.href} key={card.href}>
              <span aria-hidden="true" className="resource-icon">
                {card.icon}
              </span>
              <div>
                <h3>{card.title}</h3>
                <p>{card.description}</p>
              </div>
              <span aria-hidden="true" className="card-arrow">
                →
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section className="info-panel">
        <span aria-hidden="true" className="info-icon">
          i
        </span>
        <div>
          <h2>Yetkiler rolünüze göre uygulanır</h2>
          <p>
            Menü yalnızca erişebildiğiniz alanları gösterir. Oluşturma,
            düzenleme ve silme işlemleri ayrıca API Gateway tarafından kontrol
            edilir.
          </p>
        </div>
      </section>
    </div>
  );
}
