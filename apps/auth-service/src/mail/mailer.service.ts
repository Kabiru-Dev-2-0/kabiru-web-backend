import { Injectable, Logger } from '@nestjs/common';

export interface ActivationEmailPayload {
  to: string;
  fullName: string;
  role: string;
  activationUrl: string;
  expiresAt: Date;
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  async sendActivationEmail(payload: ActivationEmailPayload): Promise<void> {
    const driver = (process.env.MAIL_DRIVER ?? 'console').trim().toLowerCase();

    if (driver === 'console') {
      this.logger.log(
        [
          '================ [DEV ACTIVATION EMAIL] ================',
          `To         : ${payload.to} (${payload.fullName} - ${payload.role})`,
          `Link       : ${payload.activationUrl}`,
          `Expires At : ${payload.expiresAt.toISOString()}`,
          '========================================================',
        ].join('\n'),
      );
      return;
    }

    // Tempat integrasi provider production (SMTP / Resend / Postmark)
    throw new Error(
      `MAIL_DRIVER '${driver}' belum dikonfigurasi. Gunakan 'console' di dev atau tambahkan driver SMTP/Resend.`,
    );
  }
}