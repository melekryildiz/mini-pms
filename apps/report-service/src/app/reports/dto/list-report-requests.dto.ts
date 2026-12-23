export interface ListReportRequestsDto {
  // Gateway bu alanları doğrulanmış JWT'den üretir.
  userId: string;
  isAdmin: boolean;

  // İlk sayfa 1. Atlanacak kayıt sayısı (page - 1) * pageSize.
  page: number;
  pageSize: number;
}
