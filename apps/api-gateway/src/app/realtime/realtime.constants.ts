// WebSocket oda isimlerini merkezi olarak üretir.
// Katılım ve mesaj gönderme sırasında aynı format kullanılır.
export const REALTIME_ROOMS = {
  // Kullanıcıya özel oda adı oluşturur.
  user: (userId: string): string => {
    return `user:${userId}`;
  },

  // Birime özel oda adı oluşturur.
  unit: (unitId: string): string => {
    return `unit:${unitId}`;
  },
} as const;
// Gateway replikaları arasında kullanılan
// Redis Pub/Sub kanalları.
export const REALTIME_CHANNELS = {
  // Anlık ölçüm bildirimleri.
  INSTANT: 'ws:instant',

  // Alarm bildirimleri.
  ALARM: 'ws:alarm',

  // Rapor durumu bildirimleri.
  REPORT: 'ws:report',
  CALCULATION: 'ws:calculation',
} as const;

// Frontend'e gönderilecek Socket.IO event isimleri.
export const REALTIME_EVENTS = {
  // Anlık ölçüm güncellemesi.
  INSTANT: 'instant',

  // Alarm bildirimi.
  ALARM: 'alarm',

  // Rapor durum güncellemesi.
  REPORT: 'report.status',
  CALCULATION: 'calculation.result',
} as const;

// Yalnızca tanımladığımız Redis kanallarını
// kabul eden TypeScript tipi.
export type RealtimeChannel =
  (typeof REALTIME_CHANNELS)[keyof typeof REALTIME_CHANNELS];

// Gateway'in dinleyeceği Kafka topic'leri.
export const REALTIME_KAFKA_TOPICS = {
  // Alarm oluşturma ve durum değişiklikleri.
  ALARM: 'mpms.alarm.event',

  // Rapor tamamlanma bildirimleri.
  REPORT: 'mpms.report.completed',

  // Hesaplama sonuçları.
  CALCULATION: 'mpms.calculation.result',
} as const;

// Gateway Kafka consumer group adı.
// Bütün Gateway replikaları aynı grubu kullanır.
export const REALTIME_KAFKA_GROUP = 'mpms-gateway';
