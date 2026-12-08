import type { ClientProxy } from '@nestjs/microservices';
import { NEVER, of, throwError } from 'rxjs';

import { CalculationMeterClient } from './calculation-meter-client.service';

describe('CalculationMeterClient', () => {
  const send = jest.fn();
  const client = new CalculationMeterClient({ send } as unknown as ClientProxy);

  beforeEach(() => send.mockReset());
  afterEach(() => jest.useRealTimers());

  it('birim ID’siyle hesaplama sayaçlarını ister ve BIGINT kimliklerini korur', async () => {
    const meterIds = ['42', '9223372036854775807'];
    send.mockReturnValue(of(meterIds));

    await expect(client.findMeterIds('12')).resolves.toEqual(meterIds);
    expect(send).toHaveBeenCalledWith('unit.findCalculationMeterIds', {
      unitId: '12',
    });
  });

  it('boş sayaç listesini geçerli cevap olarak döndürür', async () => {
    send.mockReturnValue(of([]));

    await expect(client.findMeterIds('12')).resolves.toEqual([]);
  });

  it.each([
    { response: null },
    { response: { data: ['42'] } },
    { response: [42] },
    { response: ['0'] },
    { response: ['9223372036854775808'] },
  ])('geçersiz RPC yanıtını reddeder ($response)', async ({ response }) => {
    send.mockReturnValue(of(response));

    await expect(client.findMeterIds('12')).rejects.toThrow(
      'Unit Service geçersiz hesaplama sayacı listesi döndürdü.',
    );
  });

  it('RPC hatasını boş listeye dönüştürmeden iletir', async () => {
    const error = new Error('Unit Service unavailable');
    send.mockReturnValue(throwError(() => error));

    await expect(client.findMeterIds('12')).rejects.toBe(error);
  });

  it('RPC cevap vermezse beş saniye sonra timeout üretir', async () => {
    jest.useFakeTimers();
    send.mockReturnValue(NEVER);

    const result = expect(client.findMeterIds('12')).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await jest.advanceTimersByTimeAsync(5_000);
    await result;
  });
});
