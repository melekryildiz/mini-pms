'use client';

import { signIn } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';

export function SignInButton() {
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  const openLogin = useCallback(async () => {
    setFailed(false);
    try {
      const response = await signIn('keycloak', {
        redirect: false,
        redirectTo: '/dashboard',
      });
      if (!response.ok || response.error || !response.url) {
        setFailed(true);
        return;
      }
      window.location.assign(response.url);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void openLogin();
  }, [openLogin]);

  if (!failed) return <p role="status">Giriş ekranı açılıyor…</p>;

  return (
    <button
      className="primary-button"
      onClick={() => void openLogin()}
      type="button"
    >
      Giriş ekranını tekrar aç
    </button>
  );
}
