import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

@Entity({
  schema: 'mini_pms',
  name: 'event_outbox',
})

// Her mesajın kimliği benzersizdir.
@Unique('uq_event_outbox_event_id', ['event_id'])

// Yalnızca gönderilmeyi bekleyen mesajları kapsar.
// Migration'daki index ile aynı alanlar ve koşul.
@Index(
  'idx_event_outbox_pending',
  ['created_at', 'id'],
  { where: 'published_at IS NULL' },
)

@Index('idx_event_outbox_ready', ['destination', 'available_at', 'id'], {
  where: 'published_at IS NULL',
})

// Gönderilecek içerik bir JSON nesnesi olmalı.
@Check(
  'chk_event_outbox_payload',
  `jsonb_typeof(payload) = 'object'`,
)

@Check(
  'chk_event_outbox_destination',
  `length(btrim(destination)) > 0`,
)

@Check(
  'chk_event_outbox_message_key',
  `length(btrim(message_key)) > 0`,
)
export class EventOutboxEntity {
  // Outbox satırının veritabanı kimliği.
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
  })
  id!: string;

  // Mesaj oluşturulurken randomUUID() ile verilecek.
  // Aynı mesaj tekrar gönderilirse kimliği değişmeyecek.
  @Column({ type: 'uuid' })
  event_id!: string;

  // İlk kullanımda: mpms.calculation.jobs.
  @Column({ type: 'varchar' })
  destination!: string;

  // İlk kullanımda ilgili calculation_job ID'si.
  @Column({ type: 'varchar' })
  message_key!: string;

  // İlk kullanımda: { jobId: '101' }.
  // İleride farklı olay gövdeleri de saklanabilir.
  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;

  // Retry mesajı bu zamandan önce yayımlanamaz.
  @Column({ type: 'timestamptz', default: () => 'NOW()' })
  available_at!: Date;

  // Yeni mesajda null kalır.
  // Gönderici broker onayını aldıktan sonra dolduracak.
  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  published_at!: Date | null;
}