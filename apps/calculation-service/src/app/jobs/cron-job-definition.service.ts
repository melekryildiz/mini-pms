import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CronJobDefinitionEntity } from './entities/cron-job-definition.entity.js';

@Injectable()
export class CronJobDefinitionService {
  constructor(
    // JobsModule'deki forFeature kaydı sayesinde NestJS,
    // bu entity'nin repository'sini buraya verir.
    @InjectRepository(CronJobDefinitionEntity)
    private readonly repository: Repository<CronJobDefinitionEntity>,
  ) {}

  async findActive(): Promise<CronJobDefinitionEntity[]> {
    // Yalnızca açık zamanlamaları getir.
    // Sonuç yoksa hata yerine boş liste döner.
    return this.repository.find({
      where: {
        is_active: true,
      },

      // Tanımları her okumada aynı sırayla alalım.
      order: {
        id: 'ASC',
      },
    });
  }
}