// Proje kökünde: node --env-file=.env apps/calculation-service/scripts/verify-outbox.cjs
// Gerçek PostgreSQL kurallarını transaction içinde test eder; kayıt bırakmaz.
const assert = require('node:assert/strict');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { Client } = createRequire(path.resolve(__dirname, '../package.json'))('pg');
const db = new Client({
  host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DB,
});
const insert = `INSERT INTO mini_pms.event_outbox (event_id,destination,message_key,payload)
  VALUES ($1,$2,$3,$4::jsonb) RETURNING *`;
async function reject(values, constraint) {
  await db.query('SAVEPOINT rejected_input');
  try { await assert.rejects(db.query(insert, values), error => error.constraint === constraint); }
  finally { await db.query('ROLLBACK TO SAVEPOINT rejected_input'); await db.query('RELEASE SAVEPOINT rejected_input'); }
}
(async () => {
  await db.connect();
  await db.query('BEGIN');
  const values = [randomUUID(), 'mpms.calculation.jobs', '101', JSON.stringify({jobId:'101'})];
  const row = (await db.query(insert, values)).rows[0];
  assert.equal(row.published_at, null);
  assert(row.created_at instanceof Date);
  assert.deepEqual(row.payload, {jobId:'101'});
  await reject(values, 'uq_event_outbox_event_id');
  await db.query(insert, [randomUUID(), ...values.slice(1)]);
  console.log('PASS event ID is unique; different messages may refer to the same job; new messages are unpublished');
  for (const payload of ['[]', 'null', '1', '"text"']) {
    await reject([randomUUID(), values[1], values[2], payload], 'chk_event_outbox_payload');
  }
  await reject([randomUUID(), '   ', values[2], values[3]], 'chk_event_outbox_destination');
  await reject([randomUUID(), values[1], '', values[3]], 'chk_event_outbox_message_key');
  console.log('PASS payload must be an object; destination and message key cannot be blank');
  await db.query('UPDATE mini_pms.event_outbox SET published_at=now() WHERE id=$1', [row.id]);
  assert.equal((await db.query('SELECT id FROM mini_pms.event_outbox WHERE id=$1 AND published_at IS NULL', [row.id])).rowCount, 0);
  const index = (await db.query(`SELECT indexdef FROM pg_indexes WHERE schemaname='mini_pms'
    AND indexname='idx_event_outbox_pending'`)).rows[0];
  assert(index && /WHERE \(published_at IS NULL\)/.test(index.indexdef));
  console.log('PASS published messages leave pending selection; partial pending index exists');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { await db.query('ROLLBACK'); } finally { await db.end(); }
  console.log('Test transaction rolled back; no test rows retained');
});
