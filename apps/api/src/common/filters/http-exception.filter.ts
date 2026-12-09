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

    const refreshValidation = this.getRefreshValidationDetails(
      request,
      status,
      errorName,
      message,
    );
    if (refreshValidation) {
      this.logger.warn(
        `Request validation failed path=${request.path} status=${status} validation=${refreshValidation.join(',')}`,
      );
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

  private isMulterFileSizeLimit(exception: unknown): boolean {
    if (!exception || typeof exception !== 'object') return false;
    return (exception as { code?: string }).code === 'LIMIT_FILE_SIZE';
  }
}
