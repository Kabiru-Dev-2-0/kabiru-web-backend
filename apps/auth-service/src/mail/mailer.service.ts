import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface ActivationEmailPayload {
  to: string;
  fullName: string;
  role: string;
  activationUrl: string;
  expiresAt: Date;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private smtpTransporter: Transporter | null = null;

  private getSmtpTransporter(): Transporter {
    if (this.smtpTransporter) {
      return this.smtpTransporter;
    }

    const host = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
    const port = Number(process.env.SMTP_PORT ?? 465);
    const secure =
      process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE.trim().toLowerCase() === 'true'
        : port === 465;
    const user = process.env.SMTP_USER?.trim();
    // Hapus spasi jika App Password Google disalin bersama spasinya
    const pass = process.env.SMTP_PASS?.replace(/\s+/g, '');

    if (!user || !pass) {
      throw new Error(
        'SMTP_USER dan SMTP_PASS wajib diisi ketika MAIL_DRIVER=smtp.',
      );
    }

    this.smtpTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });

    return this.smtpTransporter;
  }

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

    if (driver === 'smtp') {
      const transporter = this.getSmtpTransporter();
      const from =
        process.env.MAIL_FROM?.trim() ||
        `Kabiru Dashboard <${process.env.SMTP_USER?.trim()}>`;
      const safeName = escapeHtml(payload.fullName);
      const safeRole = escapeHtml(payload.role.toUpperCase());
      const safeUrl = escapeHtml(payload.activationUrl);
      const expiryFormatted = payload.expiresAt.toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Jakarta',
      });

      const info = await transporter.sendMail({
        from,
        to: payload.to,
        subject: 'Aktivasi Akun Kabiru Dashboard',
        text: [
          `Halo ${payload.fullName},`,
          '',
          `Admin telah membuatkan akun Kabiru Dashboard untuk Anda dengan role ${payload.role.toUpperCase()}.`,
          'Buka tautan berikut untuk membuat kata sandi dan mengaktifkan akun Anda (berlaku 24 jam, sekali pakai):',
          payload.activationUrl,
          '',
          `Berlaku hingga: ${expiryFormatted} WIB`,
        ].join('\n'),
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #11181C; border: 1px solid #E8E8E8; border-radius: 12px;">
            <h2 style="margin: 0 0 12px; color: #2370AF;">Aktivasi Akun Kabiru Dashboard</h2>
            <p style="margin: 0 0 12px; font-size: 14px; line-height: 1.6;">
              Halo <strong>${safeName}</strong>,
            </p>
            <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #4A5568;">
              Admin telah membuatkan akun <strong>Kabiru Dashboard</strong> untuk Anda dengan hak akses <strong>${safeRole}</strong>.
              Klik tombol di bawah ini untuk menyetel kata sandi pribadi dan mengaktifkan akun Anda.
            </p>
            <div style="margin: 24px 0;">
              <a href="${safeUrl}" style="display: inline-block; background-color: #277BC0; color: #FFFFFF; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">
                Aktifkan Akun Sekarang
              </a>
            </div>
            <p style="margin: 0 0 8px; font-size: 12px; color: #606876;">
              Tautan ini hanya dapat digunakan <strong>satu kali</strong> dan berlaku hingga <strong>${escapeHtml(expiryFormatted)} WIB</strong>.
            </p>
            <p style="margin: 0; font-size: 12px; color: #606876; word-break: break-all;">
              Jika tombol tidak berfungsi, salin tautan ini ke browser Anda:<br/>
              <a href="${safeUrl}" style="color: #277BC0;">${safeUrl}</a>
            </p>
          </div>
        `,
      });

      this.logger.log(
        `Activation email sent via SMTP to=${payload.to} messageId=${info.messageId}`,
      );
      return;
    }

    throw new Error(
      `MAIL_DRIVER '${driver}' tidak dikenal. Gunakan 'console' atau 'smtp'.`,
    );
  }
}