import type { ReactNode } from 'react';
import type { AuthenticatedUser } from '@/types/auth';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { Sidebar } from './sidebar';
import { ShellControls } from './shell-controls';

export function AppShell({
  children,
  user,
}: {
  children: ReactNode;
  user: AuthenticatedUser;
}) {
  const primaryRole = user.roles.includes('admin')
    ? 'Yönetici'
    : user.roles.includes('operator')
      ? 'Operatör'
      : 'Görüntüleyici';

  return (
    <ShellControls
      sidebar={<Sidebar roles={user.roles} />}
      username={user.username}
      role={primaryRole}
      logout={<SignOutButton />}
    >
      {children}
    </ShellControls>
  );
}
