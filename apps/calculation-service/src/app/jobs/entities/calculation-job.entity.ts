import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

// Mevcut migration'daki durumlarla aynı isimleri kullanıyoruz.
export type CalculationJobStatus =
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'FAILED'
  | 'NO_DATA';

@Entity({
  schema: 'mini_pms',
  name: 'calculation_job',
})

// Bir birimin aynı türdeki aynı dönem hesabı tek iş kaydıdır.
@Unique('uq_calculation_job_unit_type_period', [
  'organization_unit_id',
  'job_type',
  'period_start',
])

// Bekleyen işleri dönemleriyle ararken kullanılacak index.
@Index('idx_calculation_job_status_period', [
  'status',
  'period_start',
])

@Index('idx_calculation_job_expired_lease', ['lease_until', 'id'], {
  where: "status = 'IN_PROGRESS'",
})

// Entity'deki tanım da migration'daki kuralla eşleşsin.
@Check(
  'chk_calculation_job_period',
  `isfinite(period_start)
   AND mod(extract(epoch FROM period_start), 900) = 0`,
)
@Check(
  'chk_calculation_job_status',
  "status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'NO_DATA')",
)
@Check('chk_calculation_job_attempt_count', 'attempt_count BETWEEN 0 AND 3')
export class CalculationJobEntity {
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'BY DEFAULT',
  })
  id!: string;

  // Bu işi hangi zamanlama tanımı başlattı?
  // İleride elle başlatılan işlerde boş olabilir.
  @Column({
    type: 'bigint',
    nullable: true,
  })
  cron_job_definition_id!: string | null;

  // Hesaplanacak birimin kimliği.
  // Sayaç ID'si değil; TM, trafo veya fider ID'sidir.
  @Column({ type: 'bigint' })
  organization_unit_id!: string;

  // Başlangıçta ENERGY_CALCULATION kullanacağız.
  // Worker hangi işlemi yapacağını buradan anlayacak.
  @Column({ type: 'varchar' })
  job_type!: string;

  // Hesaplanacak 15 dakikalık dönemin başlangıcı.
  // Örneğin 16:00, 16:00–16:15 aralığını temsil eder.
  @Column({ type: 'timestamptz' })
  period_start!: Date;

  // Yeni iş oluşturulduğunda henüz worker tarafından alınmamıştır.
  @Column({
    type: 'varchar',
    default: 'PENDING',
  })
  status!: CalculationJobStatus;

  @Column({ type: 'integer', default: 0 })
  attempt_count!: number;

  @Column({ type: 'uuid', nullable: true })
  claimed_by!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lease_until!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  next_attempt_at!: Date | null;

  @Column({ type: 'text', nullable: true })
  last_error!: string | null;

  // Worker hesabı başlattığında dolduracak.
  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  started_at!: Date | null;

  // İş terminal duruma geldiğinde doldurulacak.
  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  completed_at!: Date | null;

  // İşin hesap dönemi değil, kaydın oluşturulma zamanı.
  @CreateDateColumn({ type: 'timestamptz' })
  created_at!: Date;
}