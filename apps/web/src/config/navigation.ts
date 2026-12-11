import {
  Activity,
  Gauge,
  LayoutDashboard,
  Network,
  RadioTower,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import type { AppRole } from '@/types/auth';

export type NavigationItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  section: NavigationSection;
  // Alan boşsa oturum açmış her kullanıcı menüyü görebilir.
  roles?: readonly AppRole[];
};

export type NavigationSection = 'general' | 'monitoring' | 'analysis';

export const navigationSections: ReadonlyArray<{
  id: NavigationSection;
  label: string;
}> = [
  { id: 'general', label: 'Genel' },
  { id: 'monitoring', label: 'İzleme' },
  { id: 'analysis', label: 'Analiz' },
];

/**
 * Menü tek bir veri listesi olarak tanımlanır. Yeni bir ekran eklerken Sidebar
 * JSX'ini değiştirmek yerine bu listeye bir kayıt eklememiz yeterlidir.
 */
export const navigationItems: readonly NavigationItem[] = [
  {
    label: 'Anlık İzleme',
    href: '/instant-values',
    icon: Activity,
    section: 'monitoring',
    roles: ['admin', 'operator', 'viewer'],
  },
  {
    label: 'Genel Bakış',
    href: '/dashboard',
    icon: LayoutDashboard,
    section: 'general',
  },
  {
    label: 'Birimler',
    href: '/units',
    icon: Network,
    section: 'monitoring',
    roles: ['admin', 'operator', 'viewer'],
  },
  {
    label: 'Cihazlar',
    href: '/devices',
    icon: RadioTower,
    section: 'monitoring',
    roles: ['admin', 'operator', 'viewer'],
  },
  {
    label: 'Reaktif Limitler',
    href: '/reactive-limits',
    icon: Gauge,
    section: 'analysis',
    roles: ['admin', 'operator', 'viewer'],
  },
  {
    label: 'Reaktif Analiz',
    href: '/reactive-analysis',
    icon: Waves,
    section: 'analysis',
    roles: ['admin', 'operator', 'viewer'],
  },
];
