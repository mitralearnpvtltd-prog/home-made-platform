import {
  ArgumentsHost,
  BadRequestException,
  Logger,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RefreshSessionDto } from '../../auth/dto/refresh-session.dto';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter refresh validation diagnostic', () => {
  let filter: HttpExceptionFilter;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('logs only sanitized validation details and preserves the 400 response', async () => {
    const submittedRefreshToken = 'refresh-canary';
    const submittedAccessToken = 'access-token-canary';
    const validationPipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    });
    const exception = await validationPipe
      .transform(
        {
          refreshToken: submittedRefreshToken,
          unexpectedField: 'harmless-value',
        },
        { type: 'body', metatype: RefreshSessionDto, data: '' },
      )
      .catch((error: unknown) => error);

    expect(exception).toBeInstanceOf(BadRequestException);

    const request = {
      method: 'POST',
      path: '/api/v1/auth/refresh',
      url: '/api/v1/auth/refresh',
      body: { refreshToken: submittedRefreshToken },
      headers: {
        authorization: `Bearer ${submittedAccessToken}`,
        'x-vercel-id': 'sfo1::vercel-canary-123',
      },
    } as unknown as Request;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(exception, host);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const diagnostic = String(warnSpy.mock.calls[0][0]);
    expect(diagnostic).toContain('path=/api/v1/auth/refresh');
    expect(diagnostic).toContain('request_id=sfo1::vercel-canary-123');
    expect(diagnostic).toContain('status=400');
    expect(diagnostic).toContain('outcome=validation_rejected');
    expect(diagnostic).toContain('refreshToken:minLength');
    expect(diagnostic).toContain('unknown:whitelist');
    expect(diagnostic).not.toContain(submittedRefreshToken);
    expect(diagnostic).not.toContain(submittedAccessToken);
    expect(diagnostic).not.toContain('harmless-value');
    expect(diagnostic).not.toContain('unexpectedField');

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        message: expect.arrayContaining([
          'refreshToken must be longer than or equal to 20 characters',
          'property unexpectedField should not exist',
        ]),
      }),
    );
  });

  it('logs refresh 401 outcomes with a safe Vercel request ID only', () => {
    const request = {
      method: 'POST',
      path: '/api/v1/auth/refresh',
      url: '/api/v1/auth/refresh',
      headers: { 'x-vercel-id': 'iad1::vercel-request-456' },
    } as unknown as Request;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(
      new UnauthorizedException('Sensitive provider detail'),
      host,
    );

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const diagnostic = String(warnSpy.mock.calls[0][0]);
    expect(diagnostic).toContain('request_id=iad1::vercel-request-456');
    expect(diagnostic).toContain('status=401');
    expect(diagnostic).toContain('outcome=auth_rejected');
    expect(diagnostic).not.toContain('Sensitive provider detail');
    expect(response.status).toHaveBeenCalledWith(401);
  });

  it('does not log an untrusted Vercel request ID', () => {
    const request = {
      method: 'POST',
      path: '/api/v1/auth/refresh',
      url: '/api/v1/auth/refresh',
      headers: { 'x-vercel-id': 'bad id with secrets' },
    } as unknown as Request;
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const host = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(new UnauthorizedException(), host);

    expect(String(warnSpy.mock.calls[0][0])).toContain(
      'request_id=unavailable',
    );
    expect(String(warnSpy.mock.calls[0][0])).not.toContain('bad id');
  });

  it('does not log validation details for other endpoints', () => {
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    } as unknown as Response;
    const host = {
      switchToHttp: () => ({
        getRequest: () =>
          ({
            method: 'POST',
            path: '/api/v1/auth/login',
            url: '/api/v1/auth/login',
          }) as Request,
        getResponse: () => response,
      }),
    } as unknown as ArgumentsHost;

    filter.catch(
      new BadRequestException([
        'refreshToken must be longer than or equal to 20 characters',
      ]),
      host,
    );

    expect(warnSpy).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(400);
  });
});
