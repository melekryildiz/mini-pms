import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitCreate } from '../src/components/resources/unit-create';
import { UnitEdit } from '../src/components/resources/unit-edit';
import { UnitsManager } from '../src/components/resources/units-manager';

const { apiClient, replace } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/lib/api-client', () => ({ apiClient }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

beforeEach(() => {
  apiClient.mockResolvedValue({ data: [], total: 0 });
});

it('saves the selected unit activity before returning to the list', async () => {
  apiClient.mockResolvedValueOnce({
    code: 'TR-1',
    name: 'Trafo',
    is_active: true,
  });
  apiClient.mockRejectedValueOnce(new Error('Güncelleme başarısız'));
  render(<UnitEdit id="42" />);

  const activity = await screen.findByRole('combobox', { name: 'Aktiflik' });
  fireEvent.change(activity, { target: { value: 'passive' } });
  fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Onayla' }));
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('/units?saved=updated'),
  );
  expect(apiClient).toHaveBeenLastCalledWith(
    '/units/42',
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ code: 'TR-1', name: 'Trafo', is_active: false }),
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CRUD action visibility', () => {
  it('shows create to admin and operator', async () => {
    const { rerender } = render(<UnitsManager roles={['admin']} />);
    await screen.findByText('Kök birim bulunamadı.');
    expect(
      screen.getByRole('link', { name: 'Yeni birim' }).getAttribute('href'),
    ).toBe('/units/new');

    rerender(<UnitsManager roles={['operator']} />);
    expect(
      screen.getByRole('link', { name: 'Yeni birim' }).getAttribute('href'),
    ).toBe('/units/new');
  });

  it('keeps every write action out of the viewer DOM', async () => {
    render(<UnitsManager roles={['viewer']} />);
    await screen.findByText('Kök birim bulunamadı.');

    expect(screen.queryByRole('link', { name: 'Yeni birim' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Düzenle' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sil' })).toBeNull();
    expect(screen.getByText('İzleme')).toBeTruthy();
  });

  it('creates a substation without a parent and returns to the list', async () => {
    render(<UnitCreate />);

    const unitType = screen.getByRole('combobox', { name: 'Birim türü' });
    const parent = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Üst birim ID',
    });

    expect(parent.disabled).toBe(true);
    fireEvent.change(unitType, { target: { value: '2' } });
    expect(parent.disabled).toBe(false);
    fireEvent.change(parent, { target: { value: '42' } });
    expect(parent.value).toBe('42');

    fireEvent.change(unitType, { target: { value: '1' } });
    expect(parent.disabled).toBe(true);
    expect(parent.value).toBe('');

    fireEvent.change(screen.getByRole('textbox', { name: 'Kod' }), {
      target: { value: 'TM-1' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ad' }), {
      target: { value: 'Merkez' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/units?saved=created'),
    );
    expect(apiClient).toHaveBeenCalledWith(
      '/units',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          organization_unit_type_id: '1',
          parent_id: null,
          code: 'TM-1',
          name: 'Merkez',
        }),
      }),
    );
  });
});
