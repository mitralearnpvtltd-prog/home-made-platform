import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

type ErrorBody = {
  statusCode: number;
  error: string;
  message: string | string[];
  path: string;
  timestamp: string;
};

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const errorName =
      exception instanceof HttpException
        ? exception.name.replace(/Exception$/, '') || 'Error'
        : 'Internal Server Error';

    let message: string | string[] = 'An unexpected error occurred';

    if (exception instanceof HttpException) {
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null &&
        'message' in exceptionResponse
      ) {
        const rawMessage = (exceptionResponse as { message?: string | string[] })
          .message;
        message = rawMessage ?? exception.message;
      } else {
        message = exception.message;
      }
    } else if (this.isMulterFileSizeLimit(exception)) {
      // Map multer LIMIT_FILE_SIZE to HTTP 400 without leaking internals.
      const limitedStatus = HttpStatus.BAD_REQUEST;
      const body: ErrorBody = {
        statusCode: limitedStatus,
        error: 'Bad Request',
        message: 'Image must be 5 MB or smaller.',
        path: request.url,
        timestamp: new Date().toISOString(),
      };
      response.status(limitedStatus).json(body);
      return;
    } else if (process.env.NODE_ENV !== 'production') {
      message =
        exception instanceof Error ? exception.message : 'An unexpected error occurred';
    }

    if (this.isRefreshRequest(request) && this.isRefreshFailureStatus(status)) {
      const requestId = this.getSafeVercelRequestId(
        request.headers['x-vercel-id'],
      );
      const refreshValidation = this.getRefreshValidationDetails(
        request,
        status,
        errorName,
        message,
      );
      if (status === HttpStatus.BAD_REQUEST && refreshValidation) {
        this.logger.warn(
          `Request validation failed request_id=${requestId} path=${request.path} status=${status} outcome=validation_rejected validation=${refreshValidation.join(',')}`,
        );
      } else {
        const outcome =
          status === HttpStatus.UNAUTHORIZED ? 'auth_rejected' : 'bad_request';
        this.logger.warn(
          `Refresh request failed request_id=${requestId} path=${request.path} status=${status} outcome=${outcome}`,
        );
      }
    }

    if (!(exception instanceof HttpException) || status >= 500) {
      this.logger.error(
        `Unhandled error on ${request.method} ${request.url}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ErrorBody = {
      statusCode: status,
      error: errorName,
      message,
      path: request.url,
      timestamp: new Date().toISOString(),
    };

    response.status(status).json(body);
  }

  private getRefreshValidationDetails(
    request: Request,
    status: number,
    errorName: string,
    message: string | string[],
  ): string[] | null {
    if (
      request.method !== 'POST' ||
      !/(?:^|\/)auth\/refresh\/?$/.test(request.path) ||
      status !== HttpStatus.BAD_REQUEST ||
      errorName !== 'BadRequest' ||
      !Array.isArray(message)
    ) {
      return null;
    }

    const details: string[] = [];
    for (const entry of message) {
      if (entry === 'refreshToken must be a string') {
        details.push('refreshToken:isString');
      } else if (
        entry ===
        'refreshToken must be longer than or equal to 20 characters'
      ) {
        details.push('refreshToken:minLength');
      } else if (
        entry ===
        'refreshToken must be shorter than or equal to 4096 characters'
      ) {
        details.push('refreshToken:maxLength');
      } else if (/^property .+ should not exist$/.test(entry)) {
        details.push('unknown:whitelist');
      } else {
        return null;
      }
    }

    return details.length > 0 ? [...new Set(details)] : null;
  }

  private isRefreshRequest(request: Request): boolean {
    return (
      request.method === 'POST' &&
      /(?:^|\/)auth\/refresh\/?$/.test(request.path)
    );
  }

  private isRefreshFailureStatus(status: number): boolean {
    return (
      status === HttpStatus.BAD_REQUEST ||
      status === HttpStatus.UNAUTHORIZED
    );
  }

  private getSafeVercelRequestId(
    requestId: string | string[] | undefined,
  ): string {
    if (
      typeof requestId !== 'string' ||
      requestId.length > 128 ||
      !/^[A-Za-z0-9._:-]+$/.test(requestId)
    ) {
      return 'unavailable';
    }
    return requestId;
  }

  private isMulterFileSizeLimit(exception: unknown): boolean {
    if (!exception || typeof exception !== 'object') return false;
    return (exception as { code?: string }).code === 'LIMIT_FILE_SIZE';
  }
}
