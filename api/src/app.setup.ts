import { INestApplication, ValidationPipe } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AllExceptionsFilter } from "./common/filters/all-exceptions.filter";
import { answerHeaders } from "./common/http/answer-headers.middleware";
import { ResponseInterceptor } from "./common/interceptors/response.interceptor";
import rateLimitConfig, { type RateLimitConfig } from "./config/rate-limit.config";
import { API_GLOBAL_PREFIX } from "./swagger/swagger.config";

/**
 * Global app configuration shared between the production bootstrap (main.ts)
 * and the E2E test app factory, so tests always run against the same
 * pipes/filters/interceptors as production.
 */
export const configureApp = (app: INestApplication): void => {
  const server = app as NestExpressApplication;
  // Here rather than in a module, so it runs before the body parser and a
  // request the parser refuses carries the headers too.
  server.use(answerHeaders);
  server.disable("x-powered-by");
  // An ETag is for asking about a kept answer again, and no answer is kept.
  server.disable("etag");

  app.useGlobalInterceptors(new ResponseInterceptor());

  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost)));

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  app.setGlobalPrefix(API_GLOBAL_PREFIX);

  // Decides what `req.ip` means, and therefore whose bucket an IP-keyed rate
  // limit charges. Off by default: trusting X-Forwarded-For with no proxy in
  // front lets any caller pick their own address. See docs/rate-limiting.md.
  const { trustProxy } = app.get<RateLimitConfig>(rateLimitConfig.KEY);
  server.set("trust proxy", trustProxy);
};
