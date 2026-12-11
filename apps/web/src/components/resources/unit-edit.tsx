'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { mapFieldErrors } from '@/lib/form-errors';
import type { Unit } from '@/types/resources';

const fields = ['code', 'name', 'is_active'] as const;
type EditForm = Pick<Unit, (typeof fields)[number]>;

export function UnitEdit({ id }: { id: string }) {
  const router = useRouter();
  const path = `/units/${encodeURIComponent(id)}`;
  const [form, setForm] = useState<EditForm | null>(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof EditForm, string>>
  >({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiClient<Unit>(path, { signal: controller.signal })
      .then(({ code, name, is_active }) => {
        if (!controller.signal.aborted) setForm({ code, name, is_active });
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'Birim yüklenemedi.',
          );
        }
      });
    return () => controller.abort();
  }, [path]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setError('');
    setFieldErrors({});

    try {
      await apiClient(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      router.replace('/units?saved=updated');
    } catch (requestError) {
      const mapped = mapFieldErrors(requestError, fields);
      setFieldErrors(mapped.fields);
      setError(mapped.form ?? 'Form alanlarını kontrol edin.');
      setSaving(false);
    }
  }

  return (
    <section className="resource-page">
      <h1 className="page-title">Birimi düzenle</h1>
      {error && (
        <p className="form-alert" role="alert">
          {error}
        </p>
      )}
      {form ? (
        <div className="form-panel">
          <form onSubmit={(event) => void submit(event)}>
            <label>
              Kod
              <input
                required
                value={form.code}
                onChange={(event) =>
                  setForm({ ...form, code: event.target.value })
                }
              />
              {fieldErrors.code && (
                <small className="field-error">{fieldErrors.code}</small>
              )}
            </label>
            <label>
              Ad
              <input
                required
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
              />
              {fieldErrors.name && (
                <small className="field-error">{fieldErrors.name}</small>
              )}
            </label>
            <label>
              Aktiflik
              <select
                value={form.is_active ? 'active' : 'passive'}
                onChange={(event) =>
                  setForm({
                    ...form,
                    is_active: event.target.value === 'active',
                  })
                }
              >
                <option value="active">Aktif</option>
                <option value="passive">Pasif</option>
              </select>
              {fieldErrors.is_active && (
                <small className="field-error">{fieldErrors.is_active}</small>
              )}
            </label>
            <div className="form-actions">
              <Link className="secondary-button" href="/units">
                Vazgeç
              </Link>
              <button
                className="primary-action"
                disabled={saving}
                type="submit"
              >
                {saving ? 'Kaydediliyor…' : 'Onayla'}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div>
          {!error && <p role="status">Birim yükleniyor…</p>}
          <Link className="secondary-button" href="/units">
            Birim listesine dön
          </Link>
        </div>
      )}
    </section>
  );
}
