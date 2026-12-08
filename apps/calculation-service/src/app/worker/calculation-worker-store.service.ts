import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';

export interface ClaimedCalculationJob {
  id: string;
  organization_unit_id: string;
  period_start: Date;
  attempt_count: number;
  claimed_by: string;
  lease_until: Date;
}

export interface CalculationOutcome {
  status: 'COMPLETED' | 'NO_DATA';

  // Sonuç kayıtlarının tamamı bu transaction'ın manager'ı ile yazılır.
  // NO_DATA durumunda yazılacak kayıt yoksa bu metot boş dönebilir.
  persist(manager: EntityManager): Promise<void>;
}

const LEASE_DURATION_SECONDS = 120;

@Injectable()
export class CalculationWorkerStore {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async claim(jobId: string): Promise<ClaimedCalculationJob | undefined> {
    const token = randomUUID();

    // Tek UPDATE, durum kontrolü ile sahiplenmeyi atomik yapar.
    // İkinci worker satır kilidini bekledikten sonra artık PENDING görmez.
    const [job] = await this.db.query<ClaimedCalculationJob[]>(
      `
        WITH claimed AS (
          UPDATE mini_pms.calculation_job
          SET status = 'IN_PROGRESS',
              attempt_count = attempt_count + 1,
              claimed_by = $2::uuid,
              lease_until = clock_timestamp() + $3::int * INTERVAL '1 second',
              next_attempt_at = NULL,
              started_at = clock_timestamp(),
              completed_at = NULL
          WHERE id = $1::bigint
            AND job_type = 'ENERGY_CALCULATION'
            AND status = 'PENDING'
            AND attempt_count < 3
            AND (
              next_attempt_at IS NULL
              OR next_attempt_at <= clock_timestamp()
            )
          RETURNING id, organization_unit_id, period_start,
                    attempt_count, claimed_by, lease_until
        )
        SELECT * FROM claimed
      `,
      [jobId, token, LEASE_DURATION_SECONDS],
    );

    // PostgreSQL hiç satır güncellemediyse bu deneme işi sahiplenmedi.
    return job;
  }

  async renewLease(job: ClaimedCalculationJob): Promise<boolean> {
    const [renewed] = await this.db.query<Array<{ id: string }>>(
      `
        WITH renewed AS (
          UPDATE mini_pms.calculation_job
          SET lease_until = clock_timestamp() + $3::int * INTERVAL '1 second'
          WHERE id = $1::bigint
            AND status = 'IN_PROGRESS'
            AND claimed_by = $2::uuid
            AND lease_until > clock_timestamp()
          RETURNING id
        )
        SELECT id FROM renewed
      `,
      [job.id, job.claimed_by, LEASE_DURATION_SECONDS],
    );

    return Boolean(renewed);
  }

  async exists(jobId: string): Promise<boolean> {
    const [row] = await this.db.query<Array<{ exists: boolean }>>(
      `
        SELECT EXISTS (
          SELECT 1 FROM mini_pms.calculation_job
          WHERE id = $1::bigint AND job_type = 'ENERGY_CALCULATION'
        ) AS exists
      `,
      [jobId],
    );

    return row.exists;
  }

  async finish(
    job: ClaimedCalculationJob,
    outcome: CalculationOutcome,
  ): Promise<boolean> {
    return this.db.transaction(async (manager) => {
      // Aynı job satırına recovery de erişebilir.
      // Sonuçları yazmadan önce satırı kilitle ve sahipliği doğrula.
      const [owner] = await manager.query<Array<{ id: string }>>(
        `
        SELECT id
        FROM mini_pms.calculation_job
        WHERE id = $1::bigint
          AND status = 'IN_PROGRESS'
          AND claimed_by = $2::uuid
          AND lease_until > clock_timestamp()
        FOR UPDATE
      `,
        [job.id, job.claimed_by],
      );

      if (!owner) {
        // Bu denemenin artık iş üzerinde yazma yetkisi yok.
        return false;
      }

      // Hesap ve ağ çağrıları transaction'dan önce tamamlanmış olmalı.
      // Burada yalnızca hazır sonuçları PostgreSQL'e yazıyoruz.
      await outcome.persist(manager);

      const [finished] = await manager.query<Array<{ id: string }>>(
        `
        WITH finished AS (
          UPDATE mini_pms.calculation_job
          SET status = $3,
              completed_at = clock_timestamp(),
              claimed_by = NULL,
              lease_until = NULL,
              last_error = NULL
          WHERE id = $1::bigint
            AND status = 'IN_PROGRESS'
            AND claimed_by = $2::uuid
            AND lease_until > clock_timestamp()
          RETURNING id
        )
        SELECT id FROM finished
      `,
        [job.id, job.claimed_by, outcome.status],
      );

      if (!finished) {
        // Lease sonuç yazılırken dolduysa hata fırlat.
        // Transaction geri alınır ve sonuç satırları da kaydedilmez.
        throw new Error('Sonuç kaydedilirken worker lease süresi doldu.');
      }

      await this.recordResultEvent(manager, finished.id);
      return true;
    });
  }

  async fail(job: ClaimedCalculationJob, reason: string): Promise<boolean> {
    return this.db.transaction(async (manager) => {
      const [owner] = await manager.query<Array<{ id: string }>>(
        `
          SELECT id FROM mini_pms.calculation_job
          WHERE id = $1::bigint
            AND status = 'IN_PROGRESS'
            AND claimed_by = $2::uuid
            AND lease_until > clock_timestamp()
          FOR UPDATE
        `,
        [job.id, job.claimed_by],
      );

      // Lease dolduysa işi recovery ele alır.
      if (!owner) return false;
      await this.scheduleFailure(manager, owner.id, reason);
      return true;
    });
  }

  async recoverExpiredJobs(): Promise<number> {
    return this.db.transaction(async (manager) => {
      const jobs = await manager.query<Array<{ id: string }>>(`
        SELECT id FROM mini_pms.calculation_job
        WHERE status = 'IN_PROGRESS'
          AND lease_until <= clock_timestamp()
        ORDER BY lease_until, id
        LIMIT 25
        FOR UPDATE SKIP LOCKED
      `);

      // Her replika diğerlerinin kilitlediği işleri atlayarak ilerler.
      for (const job of jobs) {
        await this.scheduleFailure(
          manager,
          job.id,
          'Worker lease süresi doldu.',
        );
      }
      return jobs.length;
    });
  }

  private async scheduleFailure(
    manager: EntityManager,
    jobId: string,
    reason: string,
  ): Promise<void> {
    // Çağıran metot, job satırının kilidini bu transaction'da tutar.
    const [changed] = await manager.query<Array<{ status: string }>>(
      `
      WITH changed AS (
        UPDATE mini_pms.calculation_job
        SET status = CASE
              WHEN attempt_count >= 3 THEN 'FAILED'
              ELSE 'PENDING'
            END,
            completed_at = CASE
              WHEN attempt_count >= 3 THEN clock_timestamp()
              ELSE NULL
            END,
            next_attempt_at = CASE
              WHEN attempt_count < 3
              THEN clock_timestamp() + attempt_count * INTERVAL '10 seconds'
              ELSE NULL
            END,
            last_error = $2::text,
            claimed_by = NULL,
            lease_until = NULL
        WHERE id = $1::bigint
          AND status = 'IN_PROGRESS'
        RETURNING id, status, next_attempt_at
      ),
      scheduled AS (
        -- State değişikliği ve mesaj kaydı aynı SQL ifadesinde yazılır.
        -- Sahiplik kontrolü başarısızsa changed boş kalır.
        INSERT INTO mini_pms.event_outbox (
          event_id,
          destination,
          message_key,
          payload,
          available_at
        )
        SELECT
          $3::uuid,
          CASE
            WHEN status = 'FAILED' THEN 'mpms.calculation.jobs.dead'
            ELSE 'mpms.calculation.jobs'
          END,
          id::text,
          CASE
            WHEN status = 'FAILED'
            THEN jsonb_build_object('jobId', id::text, 'reason', $2::text)
            ELSE jsonb_build_object('jobId', id::text)
          END,
          COALESCE(next_attempt_at, clock_timestamp())
        FROM changed
        RETURNING id
      )
      SELECT status FROM changed
      `,
      [jobId, reason, randomUUID()],
    );

    if (changed?.status === 'FAILED') {
      await this.recordResultEvent(manager, jobId);
    }
  }

  private async recordResultEvent(
    manager: EntityManager,
    jobId: string,
  ): Promise<void> {
    await manager.query(
      `
        INSERT INTO mini_pms.event_outbox (
          event_id, destination, message_key, payload
        )
        SELECT gen_random_uuid(),
               'mpms.calculation.result',
               organization_unit_id::text,
               jsonb_build_object(
                 'jobId', id::text,
                 'unitId', organization_unit_id::text,
                 'jobType', job_type,
                 'periodStart', period_start,
                 'status', status,
                 'attemptCount', attempt_count,
                 'completedAt', completed_at
               )
        FROM mini_pms.calculation_job
        WHERE id = $1::bigint
      `,
      [jobId],
    );
  }
}
