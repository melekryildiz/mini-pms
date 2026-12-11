'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { mapFieldErrors } from '@/lib/form-errors';
import type { Device, PaginatedResult, Unit } from '@/types/resources';

type DeviceForm = {
  organization_unit_id: string;
  serial_no: string;
  role: string;
  multiplier: string;
  metadata: string;
  is_active: boolean;
};
const emptyForm: DeviceForm = {
  organization_unit_id: '',
  serial_no: '',
  role: 'MAIN',
  multiplier: '1',
  metadata: '{}',
  is_active: true,
};

export function DeviceEditor({ id }: { id?: string }) {
  const router = useRouter();
  const editing = id !== undefined;
  const path = editing ? `/devices/${encodeURIComponent(id)}` : '/devices';
  const [form, setForm] = useState<DeviceForm>(emptyForm);
  const [units, setUnits] = useState<Unit[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof DeviceForm, string>>
  >({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };

    async function load() {
      try {
        if (editing) {
          const device = await apiClient<Device>(path, options);
          if (controller.signal.aborted) return;
          setForm({
            organization_unit_id: device.organization_unit_id,
            serial_no: device.serial_no,
            role: device.role,
            multiplier: device.multiplier ?? '1',
            metadata: JSON.stringify(device.metadata ?? {}, null, 2),
            is_active: device.is_active,
          });
        } else {
          const result = await apiClient<PaginatedResult<Unit>>(
            '/units?page=1&limit=100&is_active=true',
            options,
          );
          if (controller.signal.aborted) return;
          setUnits(result.data);
        }
        setReady(true);
      } catch (error) {
        if (!controller.signal.aborted) {
          setMessage(
            error instanceof Error
              ? error.message
              : editing
                ? 'Cihaz yüklenemedi.'
                : 'Birimler yüklenemedi.',
          );
        }
      }
    }

    void load();
    return () => controller.abort();
  }, [editing, path]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFieldErrors({});
    setMessage('');
    try {
      let metadata: Record<string, unknown>;
      try {
        // Textarea kullanıcıya JSON düzenleme esnekliği verir; bozuk JSON'u
        // backend'e göndermeden önce yakalayıp doğrudan alanın altında gösteririz.
        metadata = JSON.parse(form.metadata) as Record<string, unknown>;
      } catch {
        setFieldErrors({
          metadata: 'Metadata geçerli bir JSON nesnesi olmalıdır.',
        });
        return;
      }
      const body = editing
        ? {
            serial_no: form.serial_no,
            role: form.role,
            multiplier: form.multiplier,
            metadata,
            is_active: form.is_active,
          }
        : {
            organization_unit_id: form.organization_unit_id,
            serial_no: form.serial_no,
            role: form.role,
            multiplier: form.multiplier,
            metadata,
          };
      await apiClient(path, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      router.replace(
        editing ? '/devices?saved=updated' : '/devices?saved=created',
      );
    } catch (error) {
      // API hata gövdesindeki class-validator mesajları alan adlarıyla eşleştirilir.
      const mapped = mapFieldErrors(error, [
        'organization_unit_id',
        'serial_no',
        'role',
        'multiplier',
        'metadata',
        'is_active',
      ] as const);
      setFieldErrors(mapped.fields);
      setMessage(mapped.form ?? 'Form alanlarını kontrol edin.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="resource-page">
      <h1 className="page-title">
        {editing ? 'Cihazı düzenle' : 'Yeni cihaz'}
      </h1>
      {message && (
        <p className="form-alert" role="alert">
          {message}
        </p>
      )}
      {ready ? (
        <div className="form-panel">
          <form onSubmit={(event) => void submit(event)}>
            {!editing && (
              <label>
                Birim
                <select
                  required
                  value={form.organization_unit_id}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      organization_unit_id: event.target.value,
                    })
                  }
                >
                  <option value="">Birim seçin</option>
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.code} — {unit.name}
                    </option>
                  ))}
                </select>
                {fieldErrors.organization_unit_id && (
                  <small className="field-error">
                    {fieldErrors.organization_unit_id}
                  </small>
                )}
              </label>
            )}
            <label>
              Seri numarası
              <input
                required
                value={form.serial_no}
                onChange={(event) =>
                  setForm({ ...form, serial_no: event.target.value })
                }
              />
              {fieldErrors.serial_no && (
                <small className="field-error">{fieldErrors.serial_no}</small>
              )}
            </label>
            <label>
              Cihaz rolü
              <select
                required
                value={form.role}
                onChange={(event) =>
                  setForm({ ...form, role: event.target.value })
                }
              >
                <option value="MAIN">MAIN — Ana sayaç</option>
                <option value="FEEDER">FEEDER — Fider sayacı</option>
              </select>
              {fieldErrors.role && (
                <small className="field-error">{fieldErrors.role}</small>
              )}
            </label>
            <label>
              Çarpan
              <input
                type="number"
                required
                min="0.000001"
                max="999999999999.999999"
                step="0.000001"
                value={form.multiplier}
                onChange={(event) =>
                  setForm({ ...form, multiplier: event.target.value })
                }
              />
              <small>
                Ham enerji bu değerle çarpılır. Çarpan yoksa 1 kullanılır.
              </small>
              {fieldErrors.multiplier && (
                <small className="field-error">{fieldErrors.multiplier}</small>
              )}
            </label>
            <label>
              Metadata
              <textarea
                rows={5}
                value={form.metadata}
                onChange={(event) =>
                  setForm({ ...form, metadata: event.target.value })
                }
              />
              {fieldErrors.metadata && (
                <small className="field-error">{fieldErrors.metadata}</small>
              )}
            </label>
            {editing && (
              <label className="checkbox-label">
                <input
                  checked={form.is_active}
                  onChange={(event) =>
                    setForm({ ...form, is_active: event.target.checked })
                  }
                  type="checkbox"
                />
                Aktif
              </label>
            )}
            <div className="form-actions">
              <Link className="secondary-button" href="/devices">
                Vazgeç
              </Link>
              <button
                className="primary-action"
                disabled={saving}
                type="submit"
              >
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div>
          {!message && <p role="status">Yükleniyor…</p>}
          <Link className="secondary-button" href="/devices">
            Cihaz listesine dön
          </Link>
        </div>
      )}
    </section>
  );
}
