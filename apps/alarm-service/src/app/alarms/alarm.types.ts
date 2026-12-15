// Alarmın sistem içerisinde bulunabileceği durumları
// tanımlıyoruz.

export type AlarmStatus = 'OPEN' | 'ACKNOWLEDGED' | 'CLOSED';

// Alarmın hangi limit aşımı sonucunda oluştuğunu
// belirten veri tipidir.

//
// INDUCTIVE  -> Endüktif reaktif limit aşımı.
//
// CAPACITIVE -> Kapasitif reaktif limit aşımı.
//
// IMPORT     -> Şebekeden çekilen gücün limit aşımı.
//
// EXPORT     -> Şebekeye verilen gücün limit aşımı.

export type AlarmType = 'INDUCTIVE' | 'CAPACITIVE' | 'IMPORT' | 'EXPORT';

// Operatörün alarm üzerinde gerçekleştirebileceği
// işlemleri tanımlıyoruz.
//
// ACK   -> Alarmı gördüğünü bildir.
//
// CLOSE -> Alarmı kapat.

export type AlarmAction = 'ACK' | 'CLOSE';

// PostgreSQL'deki mini_pms.alarm tablosundan
// dönen bir satırın TypeScript karşılığıdır.

export interface AlarmRow {
  // Alarmın benzersiz kimliği.
  id: string;

  // Alarmın oluşmasına neden olan ilk limit aşımı.
  limit_exceedance_id: string;

  // Alarmın ait olduğu organizasyon birimi.
  organization_unit_id: string;

  // Alarmın türü.
  alarm_type: AlarmType;

  // Alarmın mevcut durumu.
  status: AlarmStatus;

  // Aynı birim ve alarm türü için kaç farklı aşım olayının işlendiğini gösterir.
  occurrence_count: number;

  // Alarm açıklaması.
  message: string | null;

  // Alarmın ilk kez görüldüğü zaman.
  first_seen_at: Date;

  // En son aşımın işlendiği zaman.
  last_seen_at: Date;

  // Operatörün alarmı onayladığı zaman.
  // Henüz ACK verilmemişse null olur.
  acknowledged_at: Date | null;

  // Alarmı onaylayan kullanıcının adı.
  acknowledged_by: string | null;

  // Alarmın kapatıldığı zaman.
  // Alarm henüz kapatılmamışsa null olur.
  closed_at: Date | null;

  // Alarmı kapatan kullanıcının adı.
  closed_by: string | null;
}

// Durum makinesinin verebileceği kararları tanımlıyoruz.
//
// CHANGE    -> Alarmın durumu değiştirilmeli.
//
// NO_CHANGE -> İşlem daha önce gerçekleştirilmiş.
//              Mevcut kayıt korunmalı.
//
// INVALID   -> İstenen durum geçişine izin verilmiyor.
//
// Bu yapı TypeScript içerisinde discriminated union
// olarak adlandırılır.

export type AlarmTransitionResult =
  // Gerçek bir durum değişikliği yapılacaksa
  // hedef durumun ne olduğunu da döndürüyoruz.
  | {
      kind: 'CHANGE';
      nextStatus: 'ACKNOWLEDGED' | 'CLOSED';
    }

  // İşlem daha önce yapılmışsa
  // yeni bir güncelleme gerçekleştirmiyoruz.
  | {
      kind: 'NO_CHANGE';
    }

  // İş kuralına aykırı geçiş.
  | {
      kind: 'INVALID';
    };

// Calculation Service tarafından Kafka üzerinden
// yayımlanan limit aşımı olayının veri yapısı.
//
// Kafka topic: mpms.limit.exceeded
//
// Bu interface, Alarm Service'in beklediği
// mesaj alanlarını tanımlar.

export interface LimitExceededEvent {
  // Kafka olayının benzersiz kimliği.
  //
  // Dedup işlemi bu değer üzerinden yapılacak.
  // Aynı eventId ikinci kez sayılmayacak.
  eventId: string;

  // mini_pms.limit_exceedance tablosundaki
  // limit aşımı kaydının kimliği.
  exceedanceId: string;

  // Limit aşımının gerçekleştiği organizasyon birimi.
  unitId: string;

  // Ölçüm döneminin başlangıç zamanı.

  periodStart: string;

  // Hesaplamanın ait olduğu dönem türü.
  periodType: string;

  // Aşılan limitin türü.
  limitType: AlarmType;

  // Gerçekleşen ölçüm değeri.
  actualValue: string;

  // Tanımlanan limit değeri.
  limitValue: string;
}

// Operatör tarafından gönderilen ACK veya CLOSE
// işleminin sonucunu temsil eder.
//
// AlarmsService bu sonucu RPC Controller'a iletecek.

export type AlarmCommandResult =
  // İşlem başarılıysa güncel alarmı döndürüyoruz.

  | {
      kind: 'SUCCESS';
      alarm: AlarmRow;
    }

  // Veritabanında belirtilen ID'ye sahip
  // bir alarm bulunamadı.
  | {
      kind: 'NOT_FOUND';
    }

  // Alarm mevcut ancak istenen işlem
  // mevcut durum için geçerli değil.
  | {
      kind: 'INVALID_TRANSITION';
    };

// API Gateway tarafından RabbitMQ üzerinden
// Alarm Service'e gönderilecek komutun veri yapısı.

export interface AlarmCommand {
  id: string;
  username: string;
}
