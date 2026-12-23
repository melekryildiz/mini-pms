// Desteklediğimiz iki rapor türü.
export type ReportType = 'MONTHLY_REACTIVE' | 'LIMIT_EXCEEDANCE';

// Kullanıcının aylık reaktif rapor için göndereceği alanlar.
export interface MonthlyReactiveRequest {
  reportType: 'MONTHLY_REACTIVE';

  // Organizasyon birimi kimliği.
  unitId: string;

  // YYYY-MM formatında rapor dönemi.
  period: string;
}

// Kullanıcının aşım listesi için göndereceği alanlar.
export interface LimitExceedanceRequest {
  reportType: 'LIMIT_EXCEEDANCE';

  unitId: string;

  // Raporun başlangıç ve bitiş tarihleri.
  startDate: string;
  endDate: string;
}

// Gateway'in kullanıcıdan kabul edeceği rapor bilgileri.
export type ReportRequestInput =
  | MonthlyReactiveRequest
  | LimitExceedanceRequest;

// Gateway'den Report Service'e gönderilecek RPC mesajı.
export interface CreateReportRequestDto {
  // Kullanıcının istediği rapor bilgileri.
  report: ReportRequestInput;

  // Gateway tarafından doğrulanmış JWT'den alınır.
  requestedBy: string;
}
