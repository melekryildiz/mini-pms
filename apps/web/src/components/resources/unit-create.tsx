'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { mapFieldErrors } from '@/lib/form-errors';

type UnitForm = {
  organization_unit_type_id: string;
  parent_id: string;
  code: string;
  name: string;
};
const emptyForm: UnitForm = {
  organization_unit_type_id: '1',
  parent_id: '',
  code: '',
  name: '',
};

export function UnitCreate() {
  const router = useRouter();
  const [form, setForm] = useState<UnitForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof UnitForm, string>>
  >({});
  const [formError, setFormError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFieldErrors({});
    setFormError('');

    try {
      const body = {
        ...form,
        parent_id:
          form.organization_unit_type_id === '1'
            ? null
            : form.parent_id || null,
      };
      await apiClient('/units', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      router.replace('/units?saved=created');
    } catch (error) {
      // Backend class-validator mesajlarını ilgili input'un altına taşıyoruz.
      // Herhangi bir alana bağlanamayan iş kuralı hatası formun üstünde kalır.
      const mapped = mapFieldErrors(error, [
        'organization_unit_type_id',
        'parent_id',
        'code',
        'name',
      ] as const);
      setFieldErrors(mapped.fields);
      setFormError(mapped.form ?? 'Form alanlarını kontrol edin.');
      setSaving(false);
    }
  }

  return (
    <section className="resource-page">
      <h1 className="page-title">Yeni birim</h1>
      <div className="form-panel">
        <form onSubmit={(event) => void submit(event)}>
          <label>
            Birim türü
            <select
              value={form.organization_unit_type_id}
              onChange={(event) => {
                const unitType = event.target.value;
                setForm((current) => ({
                  ...current,
                  organization_unit_type_id: unitType,
                  parent_id: unitType === '1' ? '' : current.parent_id,
                }));
                if (unitType === '1') {
                  setFieldErrors((current) => ({
                    ...current,
                    parent_id: undefined,
                  }));
                }
              }}
            >
              <option value="1">Trafo merkezi</option>
              <option value="2">Transformatör</option>
              <option value="3">Fider</option>
            </select>
            {fieldErrors.organization_unit_type_id && (
              <small className="field-error">
                {fieldErrors.organization_unit_type_id}
              </small>
            )}
          </label>
          <label>
            Üst birim ID
            <input
              disabled={form.organization_unit_type_id === '1'}
              value={form.parent_id}
              onChange={(event) =>
                setForm({ ...form, parent_id: event.target.value })
              }
            />
            {fieldErrors.parent_id && (
              <small className="field-error">{fieldErrors.parent_id}</small>
            )}
          </label>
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
          {formError && (
            <p className="form-alert" role="alert">
              {formError}
            </p>
          )}
          <div className="form-actions">
            <Link className="secondary-button" href="/units">
              Vazgeç
            </Link>
            <button className="primary-action" disabled={saving} type="submit">
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
