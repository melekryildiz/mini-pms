import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

// Migration'daki izin verilen durumlarla eşleşir.
export type ReportRequestStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'FAILED';

// Entity'nin hangi şema ve tabloya karşılık geldiğini belirtir.
@Entity({
  schema: 'mini_pms',
  name: 'report_request',
})
export class ReportRequestEntity {
  // PostgreSQL tarafından otomatik üretilen primary key.
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
  })
  id!: string;

  // Rapor türünün kimliği.
  @Column({ type: 'bigint' })
  request_type_id!: string;

  // Raporun ait olduğu organizasyon birimi.
  @Column({ type: 'bigint' })
  organization_unit_id!: string;

  // Raporun mevcut durumu.
  @Column({
    type: 'varchar',
    default: 'PENDING',
  })
  status!: ReportRequestStatus;

  // Tarih aralığı ve rapora özel parametreler.
  @Column({
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  metadata!: Record<string, unknown>;

  // Raporun talep edildiği zaman.
  @Column({
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  requested_at!: Date;

  // Raporu talep eden kullanıcının kimliği.
  @Column({ type: 'varchar' })
  requested_by!: string;

  // Raporun tamamlandığı zaman.
  @Column({ type: 'timestamptz', nullable: true })
  completed_at!: Date | null;

  // Önceki migration'dan gelen dosya yolu alanı.
  @Column({ type: 'text', nullable: true })
  file_path!: string | null;

  // Worker'ın işleme başladığı zaman.
  @Column({ type: 'timestamptz', nullable: true })
  started_at!: Date | null;

  // Raporun kaç kez işleme alındığı.
  @Column({ type: 'integer', default: 0 })
  attempt_count!: number;

  // İşin mevcut sahiplenme kimliği.
  @Column({ type: 'uuid', nullable: true })
  claimed_by!: string | null;

  // Worker'ın sahiplik süresinin bitişi.
  @Column({ type: 'timestamptz', nullable: true })
  lease_until!: Date | null;

  // Rapor üretimi başarısız olursa hata açıklaması.
  @Column({ type: 'text', nullable: true })
  error_message!: string | null;

  // jsreport üzerinde saklanan raporun kimliği.
  @Column({ type: 'varchar', nullable: true })
  jsreport_report_id!: string | null;

  // Broker teslimatı aksarsa işin tekrar gönderilebileceği zaman.
  @Column({ type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  dispatch_after!: Date;

  // Kafka gönderimi onaylanana kadar sonuç olayı beklemede kalır.
  @Column({ type: 'boolean', default: false })
  event_pending!: boolean;
}
