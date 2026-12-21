// Kimlik ve rol bilgilerini Gateway doğrulanmış token'dan alır.
export interface GetReportRequestDto {
  reportRequestId: string;
  userId: string;
  isAdmin: boolean;
}
