import type {
  CreateReportRequestDto,
  ReportRequestInput,
} from '../dto/create-report-request.dto';

// PostgreSQL BIGINT veri tipinin maksimum değeri.
const MAX_BIGINT = 9_223_372_036_854_775_807n;

// Pozitif ve geçerli bir BIGINT kimliği kontrol eder.
export function isValidId(value: unknown): value is string {
  // unknown değerini BigInt'e çevirmeden önce tipini ve biçimini kontrol et.
  return (
    typeof value === 'string' &&
    /^[1-9]\d{0,18}$/.test(value) &&
    BigInt(value) <= MAX_BIGINT
  );
}

// YYYY-MM formatındaki rapor dönemini kontrol eder.
export function isValidPeriod(value: unknown): value is string {
  return (
    typeof value === 'string' && /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value)
  );
}

// YYYY-MM-DD formatındaki gerçek takvim tarihini kontrol eder.
export function isValidDate(value: unknown): value is string {
  // Öncelikle tarih formatını kontrol ediyoruz.
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  // Tarihi UTC olarak oluşturuyoruz.
  const date = new Date(`${value}T00:00:00.000Z`);

  // Geçersiz ve taşan tarihleri reddediyoruz.
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

// null ve diziler de typeof kontrolünde object olarak görünür.
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidReportRequest(
  value: unknown,
): value is ReportRequestInput {
  if (!isObject(value) || !isValidId(value.unitId)) {
    return false;
  }

  if (value.reportType === 'MONTHLY_REACTIVE') {
    return isValidPeriod(value.period);
  }

  if (value.reportType === 'LIMIT_EXCEEDANCE') {
    // YYYY-MM-DD biçimini doğruladıktan sonra tarihleri karşılaştırabiliriz.
    return (
      isValidDate(value.startDate) &&
      isValidDate(value.endDate) &&
      value.startDate < value.endDate
    );
  }

  return false;
}

// Gateway kimliği doğrular. Burada RPC mesajının yapısını kontrol ediyoruz.
export function isValidCreateReportRequest(
  value: unknown,
): value is CreateReportRequestDto {
  return (
    isObject(value) &&
    typeof value.requestedBy === 'string' &&
    value.requestedBy.trim().length > 0 &&
    isValidReportRequest(value.report)
  );
}
