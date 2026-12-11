import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceEditor } from '../src/components/resources/device-editor';
import { DevicesManager } from '../src/components/resources/devices-manager';

const { apiClient, replace } = vi.hoisted(() => ({
  apiClient: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/lib/api-client', () => ({ apiClient }));
beforeEach(({ onTestFinished }) => {
  const dialogPrototype = HTMLDialogElement.prototype;
  const dialogMethods = {
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
    close(this: HTMLDialogElement) {
      this.open = false;
    },
  };
  for (const [name, method] of Object.entries(dialogMethods)) {
    if (name in dialogPrototype) continue;
    Object.defineProperty(dialogPrototype, name, {
      configurable: true,
      value: method,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(dialogPrototype, name);
    });
  }

  apiClient.mockReset();
  replace.mockReset();
  apiClient.mockImplementation(async (path: string) =>
    path.startsWith('/units')
      ? { data: [{ id: '1', code: 'TR-1', name: 'Trafo' }], total: 1 }
      : { data: [], total: 0 },
  );
});
afterEach(cleanup);

it('sayaç formu yalnız MAIN/FEEDER sunar ve çarpanı decimal string olarak gönderir', async () => {
  render(<DeviceEditor />);
  const role = await screen.findByRole<HTMLSelectElement>('combobox', {
    name: 'Cihaz rolü',
  });
  expect(Array.from(role.options, (option) => option.value)).toEqual([
    'MAIN',
    'FEEDER',
  ]);
  const multiplier = screen.getByLabelText(/^Çarpan/) as HTMLInputElement;
  expect(multiplier.value).toBe('1');
  fireEvent.change(role, { target: { value: 'FEEDER' } });
  fireEvent.change(multiplier, { target: { value: '2.5' } });
  const form = multiplier.closest('form')!;
  fireEvent.change(form.querySelector('select')!, { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Seri numarası'), {
    target: { value: 'S-1001' },
  });
  fireEvent.submit(form);
  await waitFor(() =>
    expect(apiClient).toHaveBeenCalledWith(
      '/devices',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  const call = apiClient.mock.calls.find(
    ([path, init]) => path === '/devices' && init?.method === 'POST',
  )!;
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('/devices?saved=created'),
  );
  expect(JSON.parse(call[1].body)).toMatchObject({
    role: 'FEEDER',
    multiplier: '2.5',
    organization_unit_id: '1',
  });
});

it('düzenleme hatasında formu açık tutar ve başarıda cihaz listesine döner', async () => {
  apiClient.mockResolvedValueOnce({
    organization_unit_id: '1',
    serial_no: 'S-1001',
    role: 'MAIN',
    multiplier: '1',
    metadata: {},
    is_active: true,
  });
  apiClient.mockRejectedValueOnce(new Error('Güncelleme başarısız'));
  render(<DeviceEditor id="42" />);

  const serial = await screen.findByRole('textbox', { name: 'Seri numarası' });
  fireEvent.change(serial, { target: { value: 'S-1002' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() =>
    expect(replace).toHaveBeenCalledWith('/devices?saved=updated'),
  );
  const [path, init] = apiClient.mock.lastCall!;
  expect(path).toBe('/devices/42');
  expect(init.method).toBe('PATCH');
  expect(JSON.parse(init.body)).toMatchObject({ serial_no: 'S-1002' });
});

it('başarı mesajını cihazlar yüklenirken de gösterir', async () => {
  render(
    <DevicesManager
      roles={['admin']}
      successMessage="Başarıyla kaydedildi."
    />,
  );
  const message = screen.getByRole('status');
  expect(message.textContent).toBe('Başarıyla kaydedildi.');
  expect(document.activeElement).toBe(message);
  expect(message.style.fontWeight).toBe('400');
  const dialog = screen.getByRole('dialog');
  expect(dialog.style.borderWidth).toBe('0px');
  expect(within(dialog).getByText('✓')).toBeTruthy();
  fireEvent.click(
    within(dialog).getByRole('button', { name: 'Tamam' }),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    screen.getByRole('link', { name: 'Yeni cihaz' }).getAttribute('href'),
  ).toBe('/devices/new');
  await screen.findByText('Cihaz bulunamadı.');
});

it('cihazı yalnızca silme kutusu onaylanınca siler', async () => {
  apiClient.mockResolvedValueOnce({
    data: [{ id: '42', serial_no: 'S-1001', is_active: true }],
    total: 1,
  });
  render(<DevicesManager roles={['admin']} />);

  const deleteButton = await screen.findByRole('button', { name: 'Sil' });
  fireEvent.click(deleteButton);
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/S-1001/)).toBeTruthy();
  expect(
    apiClient.mock.calls.some(([, init]) => init?.method === 'DELETE'),
  ).toBe(false);

  fireEvent.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    apiClient.mock.calls.some(([, init]) => init?.method === 'DELETE'),
  ).toBe(false);

  fireEvent.click(deleteButton);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Sil' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(apiClient).toHaveBeenCalledWith('/devices/42', { method: 'DELETE' });
});
