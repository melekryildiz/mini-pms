import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withInfrastructure } from './infra.mjs';
import { setupClient } from './keycloak.mjs';
import { simulateMeasurement } from './measurement.mjs';
import { seedTestData } from './seed.mjs';
import { brokerEnv, gateway, withServices } from './services.mjs';
import { checkCalculation } from './calculation.mjs';
import { waitFor } from './wait-for.mjs';

const topic = 'mpms.limit.exceeded';
const { Kafka, logLevel } = createRequire(
  new URL('../../apps/alarm-service/package.json', import.meta.url),
)('kafkajs');

async function alarms(token, signal) {
  const res = await fetch(gateway + '/api/alarms', {
    headers: { Authorization: 'Bearer ' + token },
    signal,
  });
  assert.equal(res.status, 200, 'Alarm listesi HTTP ' + res.status);
  return res.json();
}

async function replay(secrets, event) {
  const kafka = new Kafka({
    clientId: 'e2e-replay',
    brokers: [brokerEnv(secrets).KAFKA_BROKERS],
    logLevel: logLevel.NOTHING,
  });
  const producer = kafka.producer();
  const admin = kafka.admin();
  try {
    await producer.connect();
    await admin.connect();
    const [sent] = await producer.send({
      topic,
      acks: -1,
      messages: [
        {
          key: event.message_key,
          value: JSON.stringify({ ...event.payload, eventId: event.event_id }),
        },
      ],
    });
    // Üretici onayı tüketici onayı değildir. Aynı partition'ın commit'ini bekle.
    await waitFor(
      async () => {
        const [group] = await admin.fetchOffsets({
          groupId: 'mpms.alarm-service',
          topics: [topic],
        });
        const offset = group?.partitions.find(
          (p) => p.partition === sent.partition,
        )?.offset;
        return offset != null && BigInt(offset) > BigInt(sent.baseOffset);
      },
      { label: 'Tekrar gönderilen olayın offset commit işlemi' },
    );
  } finally {
    await Promise.all([admin.disconnect(), producer.disconnect()]);
  }
}

export async function checkAlarm(secrets, token, fixture, exceedance, db) {
  const id = fixture.tr.id;
  // Aynı ölçüm INTERVAL, DAY ve MONTH için ayrı olaylar oluşturabilir.
  const events = await waitFor(
    async () => {
      const rows = await db.query(
        `SELECT o.event_id,o.payload,o.message_key,p.event_id AS processed
 FROM mini_pms.event_outbox o LEFT JOIN mini_pms.alarm_processed_event p ON p.event_id=o.event_id
 WHERE o.destination=$1 AND o.message_key=$2 AND o.payload->>'limitType'='INDUCTIVE'`,
        [topic, id],
      );
      return rows.length && rows.every((row) => row.processed) && rows;
    },
    { label: 'Endüktif aşım olaylarının tüketilmesi' },
  );
  const event = events.find((e) => e.payload.exceedanceId === exceedance.id);
  assert.ok(event, 'Hesaplanan dönem aşımı tüketilmedi');
  const find = async () => {
    const rows = await alarms(token, AbortSignal.timeout(8000));
    const matches = rows.filter(
      (row) => row.unitId === id && row.alarmType === 'INDUCTIVE',
    );
    assert.equal(matches.length, 1, 'Trafo için tek endüktif alarm bekleniyor');
    assert.equal(matches[0].status, 'OPEN');
    assert.equal(matches[0].occurrenceCount, events.length);
    return matches[0];
  };
  const before = await find();
  await replay(secrets, event);
  const after = await find();
  assert.equal(after.id, before.id);
  console.log('Alarm ve dedup doğrulandı', {
    id: after.id,
    unit: id,
    status: after.status,
    before: before.occurrenceCount,
    after: after.occurrenceCount,
  });
  return after;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await withInfrastructure(({ secrets }) =>
    withServices(
      secrets,
      ['unit-service', 'ingestion-service', 'api-gateway', 'alarm-service'],
      async () => {
        const client = await setupClient(secrets);
        const fixture = await seedTestData(await client.getToken());
        const token = await client.grantUnits([fixture.tr.id]);
        const measurement = await simulateMeasurement(secrets, token, fixture);
        await checkCalculation(
          secrets,
          token,
          fixture,
          measurement,
          (exceedance, db) =>
            checkAlarm(secrets, token, fixture, exceedance, db),
        );
      },
    ),
  );
}
