'use client';

import { useRef, useSyncExternalStore } from 'react';

const eventName = 'mini-pms-theme-change';
const thumbTravel = 28;

function subscribe(onChange: () => void) {
  window.addEventListener(eventName, onChange);
  return () => window.removeEventListener(eventName, onChange);
}

function isDark() {
  return document.documentElement.dataset.theme === 'dark';
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const pointer = useRef<{ id: number; origin: number; start: number } | null>(
    null,
  );
  const dragged = useRef(false);

  function setTheme(dark: boolean) {
    const theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.cookie = `mini-pms-theme=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
    window.dispatchEvent(new Event(eventName));
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      role="switch"
      aria-label="Koyu tema"
      aria-checked={dark}
      onClick={(event) => {
        if (event.detail === 0 || !dragged.current) setTheme(!isDark());
        dragged.current = false;
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        dragged.current = false;
        pointer.current = {
          id: event.pointerId,
          origin: event.clientX,
          start: isDark() ? thumbTravel : 0,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const gesture = pointer.current;
        if (gesture?.id !== event.pointerId) return;
        const delta = event.clientX - gesture.origin;
        if (Math.abs(delta) > 5) dragged.current = true;
        if (!dragged.current) return;
        const offset = Math.max(
          0,
          Math.min(thumbTravel, gesture.start + delta),
        );
        event.currentTarget.style.setProperty('--drag-offset', `${offset}px`);
      }}
      onPointerUp={(event) => {
        const gesture = pointer.current;
        if (gesture?.id !== event.pointerId) return;
        const delta = event.clientX - gesture.origin;
        if (Math.abs(delta) > 5) dragged.current = true;
        if (dragged.current && delta !== 0) setTheme(delta > 0);
        pointer.current = null;
        event.currentTarget.style.removeProperty('--drag-offset');
      }}
      onLostPointerCapture={(event) => {
        pointer.current = null;
        event.currentTarget.style.removeProperty('--drag-offset');
      }}
    >
      <span className="theme-switch-thumb" aria-hidden="true" />
      <span className="theme-switch-sun" aria-hidden="true">
        ☀
      </span>
      <span className="theme-switch-moon" aria-hidden="true">
        ☾
      </span>
    </button>
  );
}
