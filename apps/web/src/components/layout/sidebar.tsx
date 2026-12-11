'use client';

import { Zap } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { navigationItems, navigationSections } from '@/config/navigation';
import { hasAnyRole } from '@/lib/permissions';
import type { AppRole } from '@/types/auth';

export function Sidebar({ roles }: { roles: AppRole[] }) {
  const pathname = usePathname();

  const visibleItems = navigationItems.filter(
    (item) => !item.roles || hasAnyRole(roles, item.roles),
  );

  return (
    <aside className="sidebar" id="app-sidebar">
      <div className="brand">
        <Zap size={22} fill="currentColor" aria-hidden="true" />
        <strong>mini.pms</strong>
      </div>

      <nav aria-label="Ana menü" className="navigation">
        {navigationSections.map((section) => {
          const sectionItems = visibleItems.filter(
            (item) => item.section === section.id,
          );

          if (sectionItems.length === 0) return null;

          return (
            <div className="nav-section" key={section.id}>
              <p className="nav-section-title">{section.label}</p>

              <div className="nav-section-links">
                {sectionItems.map(({ icon: Icon, ...item }) => {
                  // Alt detay sayfalarında da üst menü kaydı aktif görünür.
                  const isActive =
                    pathname === item.href ||
                    pathname.startsWith(`${item.href}/`);

                  return (
                    <Link
                      aria-current={isActive ? 'page' : undefined}
                      className={isActive ? 'nav-link active' : 'nav-link'}
                      href={item.href}
                      key={item.href}
                      aria-label={item.label}
                      data-label={item.label}
                    >
                      <span aria-hidden="true" className="nav-icon">
                        <Icon size={18} />
                      </span>
                      <span className="nav-copy">
                        <strong>{item.label}</strong>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </aside>
  );
}
