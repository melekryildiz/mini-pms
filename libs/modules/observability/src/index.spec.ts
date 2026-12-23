import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import { RmqRecordBuilder } from '@nestjs/microservices';
import { defer, firstValueFrom } from 'rxjs';
import {
  correlationId,
  requests,
  CorrelationSerializer,
  CorrelationInterceptor,
  StructuredLogger,
  header,
} from './index.js';

it('geçersiz veya eksik kimliği değiştirir', () => {
  const id = randomUUID();
  expect(correlationId(id)).toBe(id);
  expect(correlationId('unsafe\ninput')).toMatch(/^[a-f0-9-]{36}$/);
  expect(correlationId(undefined)).not.toEqual(correlationId(undefined));
});
it('eş zamanlı RPC aboneliklerinin bağlamını ayırır', async () => {
  const logger = new StructuredLogger('test');
  jest.spyOn(logger, 'write').mockImplementation(() => undefined);
  const interceptor = new CorrelationInterceptor(logger);
  const ids = [randomUUID(), randomUUID()];
  const calls = ids.map((id, i) => {
    const ctx = {
      getType: () => 'rpc',
      switchToRpc: () => ({
        getContext: () => ({
          getPattern: () => 'alarm.list',
          getMessage: () => ({ properties: { headers: { [header]: id } } }),
        }),
      }),
    } as unknown as ExecutionContext;
    return firstValueFrom(
      interceptor.intercept(ctx, {
        handle: () =>
          defer(async () => {
            await new Promise((resolve) => setTimeout(resolve, i ? 1 : 10));
            return requests.getStore();
          }),
      }),
    );
  });
  expect(await Promise.all(calls)).toEqual(ids);
  expect(requests.getStore()).toBeUndefined();
});
it('mesajı, kayıt seçeneklerini ve mevcut header alanlarını korur', () => {
  const id = randomUUID();
  const data = new RmqRecordBuilder({ unitId: '5' })
    .setOptions({ persistent: true, headers: { attempt: '1' } })
    .build();
  const packet = requests.run(id, () =>
    new CorrelationSerializer().serialize({ pattern: 'job', data }),
  );
  expect(packet).toMatchObject({
    data: { unitId: '5' },
    options: { persistent: true, headers: { attempt: '1', [header]: id } },
  });
});
it('JSON logda kimliği taşır, hassas alanları maskeler', () => {
  const id = randomUUID();
  const output = jest
    .spyOn(process.stdout, 'write')
    .mockImplementation(() => true);
  try {
    requests.run(id, () =>
      new StructuredLogger('alarm-service').log({ token: 'hidden', count: 1n }),
    );
    expect(JSON.parse(String(output.mock.calls[0][0]))).toMatchObject({
      service: 'alarm-service',
      correlationId: id,
      message: { token: '[redacted]', count: '1' },
    });
  } finally {
    output.mockRestore();
  }
});
