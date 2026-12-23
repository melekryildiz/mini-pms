import { NextResponse, type NextRequest } from 'next/server';
import { gatewayAuth } from '@/auth';

// Yalnız aynı origin'deki Socket.IO el sıkışması için. Refresh token sunucuda kalır.
export const POST: (
  req: NextRequest,
  context: { params: Promise<Record<string, string | string[] | undefined>> },
) => Response | void | Promise<Response | void> = gatewayAuth(async (req) => {
  if (
    req.headers.get('origin') !== req.nextUrl.origin ||
    req.headers.get('x-mpms-realtime') !== '1'
  )
    return new NextResponse(null, { status: 403 });
  if (!req.auth?.accessToken || req.auth.error)
    return new NextResponse(null, { status: 401 });
  return NextResponse.json(
    { token: req.auth.accessToken },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
