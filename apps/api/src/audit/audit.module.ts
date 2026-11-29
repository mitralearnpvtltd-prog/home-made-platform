import { Global, Module } from '@nestjs/common';
import { AdminAuditInterceptor } from './admin-audit.interceptor';
import { AdminAuditService } from './admin-audit.service';

@Global()
@Module({
  providers: [AdminAuditService, AdminAuditInterceptor],
  exports: [AdminAuditService, AdminAuditInterceptor],
})
export class AuditModule {}
