import { Injectable, Logger } from '@nestjs/common';

import { RealtimeGateway } from './realtime.gateway';
import {
  REALTIME_CHANNELS,
  REALTIME_EVENTS,
  REALTIME_ROOMS,
} from './realtime.constants';

@Injectable()
export class RealtimeNotificationService {
  private readonly logger = new Logger(RealtimeNotificationService.name);

  constructor(private readonly gateway: RealtimeGateway) {}

  // Redis üzerinden gelen mesajları
  // ilgili bildirim metoduna yönlendirir.
  dispatch(channel: string, message: string): void {
    // Dışarıdan gelen verinin tipini henüz bilmiyoruz.
    let payload: unknown;

    try {
      // Redis'ten gelen JSON metnini nesneye dönüştür.
      payload = JSON.parse(message);
    } catch {
      // Bozuk JSON mesajlarını işleme.
      this.logger.warn('Invalid Redis JSON message');

      return;
    }

    // Mesajın geldiği kanala göre yönlendirme yap.
    switch (channel) {
      // Anlık sayaç ölçümü.
      case REALTIME_CHANNELS.INSTANT:
        this.sendInstant(payload);

        break;

      // Alarm bildirimi.
      case REALTIME_CHANNELS.ALARM:
        this.sendAlarm(payload);

        break;

      // Hesaplama işi tamamlandı.
      case REALTIME_CHANNELS.CALCULATION:
        this.sendCalculationResult(payload);
        break;

      case REALTIME_CHANNELS.REPORT:
        this.sendReport(payload);

        break;

      // Tanımlanmamış kanal.
      default:
        this.logger.warn(`Unknown realtime channel: ${channel}`);
    }
  }

  // Hesaplama sonucunu ilgili birim odasına gönder.
  private sendCalculationResult(payload: unknown): void {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      this.logger.warn('Invalid calculation result');
      return;
    }

    // Calculation Service'in outbox alanlarını doğrula ve yalnızca bunları ilet.
    const {
      eventId,
      jobId,
      unitId,
      jobType,
      periodStart,
      status,
      attemptCount,
      completedAt,
    } = payload as Record<string, unknown>;
    if (
      typeof unitId !== 'string' ||
      !/^[1-9]\d*$/.test(unitId) ||
      typeof jobId !== 'string' ||
      !/^[1-9]\d*$/.test(jobId) ||
      typeof eventId !== 'string' ||
      !eventId.trim() ||
      typeof jobType !== 'string' ||
      !jobType.trim() ||
      typeof periodStart !== 'string' ||
      !Number.isFinite(Date.parse(periodStart)) ||
      (status !== 'COMPLETED' && status !== 'NO_DATA' && status !== 'FAILED') ||
      typeof attemptCount !== 'number' ||
      !Number.isSafeInteger(attemptCount) ||
      attemptCount < 0 ||
      (completedAt !== null &&
        (typeof completedAt !== 'string' ||
          !Number.isFinite(Date.parse(completedAt))))
    ) {
      this.logger.warn('Invalid calculation result fields');
      return;
    }

    this.gateway.server
      .to(REALTIME_ROOMS.unit(unitId))
      .emit(REALTIME_EVENTS.CALCULATION, {
        eventId,
        jobId,
        unitId,
        jobType,
        periodStart,
        status,
        attemptCount,
        completedAt,
      });
  }

  private sendAlarm(payload: unknown): void {
    // Mesajın yönlendirme için gerekli alanlarını kontrol et.
    if (!this.isAlarmPayload(payload)) {
      this.logger.warn('Invalid alarm notification payload');

      return;
    }

    // Birimin oda adını merkezi fonksiyondan üret.
    const room = REALTIME_ROOMS.unit(payload.unitId);

    // Yalnızca ilgili birimin odasına mesaj gönder.
    this.gateway.server.to(room).emit(REALTIME_EVENTS.ALARM, payload);
  }

  // Runtime sırasında alarm verisinin asgari
  // yönlendirme alanlarını doğrular.
  private isAlarmPayload(payload: unknown): payload is {
    alarmId: string;
    unitId: string;
    status: string;
  } {
    return (
      typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      'alarmId' in payload &&
      typeof payload.alarmId === 'string' &&
      payload.alarmId.trim().length > 0 &&
      'unitId' in payload &&
      typeof payload.unitId === 'string' &&
      /^[1-9]\d*$/.test(payload.unitId) &&
      'status' in payload &&
      typeof payload.status === 'string' &&
      payload.status.trim().length > 0
    );
  }
  // Anlık sayaç ölçümünü ilgili birimin
  // WebSocket odasına gönderir.
  private sendInstant(payload: unknown): void {
    // Mesajın gerekli alanlarını doğrula.
    if (!this.isInstantPayload(payload)) {
      this.logger.warn('Invalid instant measurement payload');

      return;
    }

    // Ölçümün ait olduğu organizasyon biriminden
    // oda adını oluştur.
    const room = REALTIME_ROOMS.unit(payload.organizationUnitId);

    // Yalnızca ilgili birim odasına gönder.
    this.gateway.server.to(room).emit(REALTIME_EVENTS.INSTANT, payload);
  }
  // Anlık ölçüm mesajının yönlendirme için
  // gerekli temel alanlarını doğrular.
  private isInstantPayload(payload: unknown): payload is {
    deviceId: string;
    organizationUnitId: string;
    periodStart: string;
  } {
    return (
      // Mesaj bir nesne olmalı.
      typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      // Cihaz kimliği bulunmalı.
      'deviceId' in payload &&
      typeof payload.deviceId === 'string' &&
      payload.deviceId.trim().length > 0 &&
      // Organizasyon birimi geçerli olmalı.
      'organizationUnitId' in payload &&
      typeof payload.organizationUnitId === 'string' &&
      /^[1-9]\d*$/.test(payload.organizationUnitId) &&
      // Ölçüm zamanı geçerli olmalı.
      'periodStart' in payload &&
      typeof payload.periodStart === 'string' &&
      Number.isFinite(Date.parse(payload.periodStart))
    );
  }
  // Rapor durumunu yalnızca rapor sahibinin
  // kullanıcı odasına gönderir.
  private sendReport(payload: unknown): void {
    // Gelen rapor mesajını doğrula.
    if (!this.isReportPayload(payload)) {
      this.logger.warn('Invalid report notification payload');

      return;
    }

    // Keycloak kullanıcı kimliği üzerinden
    // kişisel oda adını oluştur.
    const room = REALTIME_ROOMS.user(payload.userId);

    // Kullanıcının bütün aktif bağlantılarına
    // rapor durumunu gönder.
    this.gateway.server.to(room).emit(REALTIME_EVENTS.REPORT, {
      reportRequestId: payload.reportRequestId,
      status: payload.status,
    });
  }
  // Rapor bildirimindeki zorunlu alanları doğrular.
  private isReportPayload(payload: unknown): payload is {
    reportRequestId: string;
    userId: string;
    status: 'COMPLETED' | 'FAILED';
  } {
    return (
      typeof payload === 'object' &&
      payload !== null &&
      !Array.isArray(payload) &&
      // Rapor talebinin kimliği.
      'reportRequestId' in payload &&
      typeof payload.reportRequestId === 'string' &&
      payload.reportRequestId.trim().length > 0 &&
      // Rapor sahibinin kullanıcı kimliği.
      'userId' in payload &&
      typeof payload.userId === 'string' &&
      payload.userId.trim().length > 0 &&
      // Desteklenen rapor sonuç durumları.
      'status' in payload &&
      (payload.status === 'COMPLETED' || payload.status === 'FAILED')
    );
  }
}
