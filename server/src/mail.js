import fs from 'node:fs';
import nodemailer from 'nodemailer';

export function createMemoryMailer({ mailboxPath = '' } = {}) {
  const sent = [];
  return {
    kind: 'memory',
    sent,
    configured: true,
    async send(message) {
      const item = {
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        createdAt: new Date().toISOString()
      };
      sent.push(item);
      if (mailboxPath) {
        fs.writeFileSync(mailboxPath, JSON.stringify({ text: item.text, createdAt: item.createdAt }), 'utf8');
      }
      return { ok: true };
    }
  };
}

export function createSmtpMailer(config) {
  if (!config.smtpUrl || !config.mailFrom) {
    return {
      kind: 'smtp',
      configured: false,
      async send() {
        const err = new Error('mail_not_configured');
        err.code = 'mail_not_configured';
        throw err;
      }
    };
  }
  const transporter = nodemailer.createTransport(config.smtpUrl);
  return {
    kind: 'smtp',
    configured: true,
    async send(message) {
      await transporter.sendMail({
        from: config.mailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html
      });
      return { ok: true };
    }
  };
}

export function createMailer(config, override) {
  if (override) return override;
  if (config.mailTransport === 'memory') {
    return createMemoryMailer({ mailboxPath: process.env.LLM30_TEST_MAILBOX || '' });
  }
  return createSmtpMailer(config);
}

export function loginMailContent(verifyUrl, ttlMinutes) {
  const subject = 'LLM 30 登录链接';
  const text = [
    '你正在登录 LLM 30 学习手册，以便同步学习笔记。',
    '',
    `请在 ${ttlMinutes} 分钟内打开下面的一次性链接：`,
    verifyUrl,
    '',
    '如果这不是你本人的操作，可以忽略这封邮件。'
  ].join('\n');
  const html = `<p>你正在登录 LLM 30 学习手册，以便同步学习笔记。</p><p>请在 ${ttlMinutes} 分钟内打开这个一次性链接：</p><p><a href="${verifyUrl}">${verifyUrl}</a></p><p>如果这不是你本人的操作，可以忽略这封邮件。</p>`;
  return { subject, text, html };
}
