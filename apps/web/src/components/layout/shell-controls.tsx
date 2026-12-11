'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, PanelLeft, PanelLeftClose } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { navigationItems } from '@/config/navigation';
import { ThemeToggle } from './theme-toggle';

export function ShellControls({
  sidebar,
  children,
  logout,
  username,
  role,
}: {
  sidebar: ReactNode;
  children: ReactNode;
  logout: ReactNode;
  username: string;
  role: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();
  const item = navigationItems.find(
    ({ href }) => pathname === href || pathname.startsWith(`${href}/`),
  );
  const isDetail = item && pathname !== item.href;
  return (
    <div className="app-shell" data-collapsed={collapsed}>
      {sidebar}
      <div className="app-main">
        <header className="topbar">
          <div className="topbar-start">
            <button
              type="button"
              className="sidebar-toggle"
              aria-controls="app-sidebar"
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Menüyü genişlet' : 'Menüyü daralt'}
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? (
                <PanelLeft size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            <nav aria-label="Sayfa yolu" className="topbar-breadcrumb">
              {isDetail ? (
                <>
                  <Link href={item.href}>{item.label}</Link>
                  <span aria-hidden="true"> / </span>
                  <span aria-current="page">Detay</span>
                </>
              ) : (
                <span aria-current="page">{item?.label ?? 'Mini PMS'}</span>
              )}
            </nav>
          </div>
          <div className="topbar-actions">
            <ThemeToggle />
            <details
              className="profile-menu"
              onKeyDown={(event) => {
                if (event.key === 'Escape' && event.currentTarget.open) {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary')?.focus();
                }
              }}
            >
              <summary aria-label={`${username}, ${role}, profil menüsü`}>
                <span aria-hidden="true" className="user-avatar">
                  {username.slice(0, 1).toLocaleUpperCase('tr-TR')}
                </span>
                <span className="user-summary">
                  <strong>{username}</strong>
                  <span className="role-badge">{role}</span>
                </span>
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              <div className="profile-actions">{logout}</div>
            </details>
          </div>
        </header>
        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
