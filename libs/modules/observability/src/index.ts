import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  CallHandler,
  ExecutionContext,
  INestApplication,
  LoggerService,
  NestInterceptor,
} from '@nestjs/common';
import type { ReadPacket, RmqContext } from '@nestjs/microservices';
import { RmqRecordSerializer } from '@nestjs/microservices/serializers/rmq-record.serializer.js';
import { Observable, tap } from 'rxjs';

export const header = 'x-correlation-id';
export const requests = new AsyncLocalStorage<string>();
export function correlationId(input: unknown): string {
  return typeof input === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(input)
    ? input
    : randomUUID();
}

// Nest'in RmqRecord seçeneklerini ve RPC yanıt eşleştirme anahtarını koru.
export class CorrelationSerializer extends RmqRecordSerializer {
  override serialize(packet: ReadPacket) {
    const message = super.serialize(packet);
    const options = message.options;
    return {
      ...message,
      options: {
        ...options,
        headers: {
          ...options?.headers,
          [header]:
            requests.getStore() ?? correlationId(options?.headers?.[header]),
        },
      },
    };
  }
}

export class StructuredLogger implements LoggerService {
  constructor(private readonly service: string) {}
  write(level: string, message: unknown, fields: Record<string, unknown> = {}) {
    const seen = new WeakSet<object>();
    const entry = {
      timestamp: new Date().toISOString(),
      service: this.service,
      level,
      correlationId: requests.getStore(),
      message,
      ...fields,
    };
    let line: string;
    try {
      line = JSON.stringify(entry, (key, value) => {
        if (/password|authorization|cookie|token|secret/i.test(key))
          return '[redacted]';
        if (typeof value === 'string')
          return value
            .replace(/(Bearer\s+)[^\s]+/gi, '$1[redacted]')
            .replace(/(\w+:\/\/)[^/@\s]+@/g, '$1[redacted]@');
        if (typeof value === 'bigint') return String(value);
        if (value && typeof value === 'object') {
          if (seen.has(value)) return '[circular]';
          seen.add(value);
          if (value instanceof Error)
            return {
              name: value.name,
              message: value.message,
              stack: value.stack,
            };
        }
        return value;
      });
    } catch {
      line = JSON.stringify({
        service: this.service,
        level,
        correlationId: requests.getStore(),
        message: 'Log serialization failed',
      });
    }
    process.stdout.write(line + '\n');
  }
  private record(level: string, message: unknown, args: unknown[]) {
    const context =
      typeof args.at(-1) === 'string' && !(args.at(-1) as string).includes('\n')
        ? args.pop()
        : undefined;
    this.write(level, message, {
      context,
      args: args.length ? args : undefined,
    });
  }
  log(m: unknown, ...args: unknown[]) {
    this.record('info', m, args);
  }
  warn(m: unknown, ...args: unknown[]) {
    this.record('warn', m, args);
  }
  error(m: unknown, ...args: unknown[]) {
    this.record('error', m, args);
  }
  debug(m: unknown, ...args: unknown[]) {
    this.record('debug', m, args);
  }
  verbose(m: unknown, ...args: unknown[]) {
    this.record('verbose', m, args);
  }
  fatal(m: unknown, ...args: unknown[]) {
    this.record('fatal', m, args);
  }
}

export class CorrelationInterceptor implements NestInterceptor {
  constructor(private readonly logger: StructuredLogger) {}
  intercept(ctx: ExecutionContext, next: CallHandler) {
    if (ctx.getType() !== 'rpc') return next.handle();
    const rmq = ctx.switchToRpc().getContext<RmqContext>();
    const id = correlationId(rmq.getMessage().properties.headers?.[header]);
    const pattern = rmq.getPattern();
    // Observable tembeldir. Aboneliğin kendisini de istek bağlamında başlat.
    return new Observable((subscriber) =>
      requests.run(id, () => {
        this.logger.write('info', 'rpc.received', { pattern });
        return next
          .handle()
          .pipe(
            tap({
              complete: () =>
                this.logger.write('info', 'rpc.completed', { pattern }),
              error: () =>
                this.logger.write('error', 'rpc.failed', { pattern }),
            }),
          )
          .subscribe(subscriber);
      }),
    );
  }
}

export function observe(app: INestApplication, service: string) {
  const logger = new StructuredLogger(service);
  app.useLogger(logger);
  app.useGlobalInterceptors(new CorrelationInterceptor(logger));
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const id = correlationId(req.headers[header]);
    res.setHeader(header, id);
    const start = Date.now();
    const fields = { method: req.method, path: req.url?.split('?')[0] };
    requests.run(id, () => {
      logger.write('info', 'http.received', fields);
      res.once('finish', () =>
        requests.run(id, () =>
          logger.write(
            res.statusCode >= 500
              ? 'error'
              : res.statusCode >= 400
                ? 'warn'
                : 'info',
            'http.completed',
            {
              ...fields,
              status: res.statusCode,
              durationMs: Date.now() - start,
            },
          ),
        ),
      );
      next();
    });
  });
}
