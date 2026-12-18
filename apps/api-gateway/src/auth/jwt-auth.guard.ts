import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { Reflector } from '@nestjs/core';

import type { Request } from 'express';

import { IS_PUBLIC_KEY } from './decorators/public.decorator';

// Ortak JWT doğrulama servisimizi içeri aktarıyoruz.
import { JwtTokenService } from './jwt-token.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    // Endpoint üzerindeki decorator bilgilerini okumamızı sağlar.
    private readonly reflector: Reflector,

    // JWT doğrulama işlemini ortak servise devrediyoruz.
    private readonly jwtTokenService: JwtTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 1. Endpoint @Public() ile işaretlenmiş mi?
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Public endpoint için token kontrolü yapma.
    if (isPublic) {
      return true;
    }

    // 2. Gelen HTTP isteğini al.
    const request = context.switchToHttp().getRequest<Request>();

    // 3. Authorization header'ını oku.
    const authorization = request.headers.authorization;

    // Bearer formatında token gönderilmiş mi?
    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Bearer token is required');
    }

    // "Bearer " kısmını çıkar ve token'ı elde et.
    const token = authorization.slice(7).trim();

    // Boş token gönderilmesini engelle.
    if (!token) {
      throw new UnauthorizedException('Access token is missing');
    }

    try {
      // 4. Token doğrulamasını ortak servise yaptır.
      const payload = await this.jwtTokenService.verifyToken(token);

      // 5. Doğrulanmış kullanıcı bilgilerini
      // HTTP request nesnesine ekle.
      Object.assign(request, {
        user: payload,
      });

      // 6. İsteğin devam etmesine izin ver.
      return true;
    } catch {
      // Token geçersizse HTTP 401 döndür.
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
