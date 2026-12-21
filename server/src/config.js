const DEFAULTS = {
  port: 8787,
  host: '127.0.0.1',
  dbPath: './data/notes.sqlite',
  appOrigin: 'http://127.0.0.1:8787',
  cookieSecure: false,
  sessionDays: 30,
  magicLinkTtlMinutes: 15,
  allowedEmails: [],
  mailTransport: 'smtp',
  smtpUrl: '',
  mailFrom: '',
  staticHtmlPath: '',
  bodyLimitBytes: 64 * 1024,
  noteMaxChars: 16000,
  minDayId: 1,
  maxDayId: 30
};

function parseBool(value, fallback) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function parseAllowedEmails(value) {
  if (!value || !String(value).trim()) return [];
  return String(value)
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(env = process.env, overrides = {}) {
  const mailTransport = String(overrides.mailTransport || env.MAIL_TRANSPORT || DEFAULTS.mailTransport).trim().toLowerCase();
  return {
    port: Number(overrides.port ?? env.PORT ?? DEFAULTS.port),
    host: String(overrides.host ?? env.HOST ?? DEFAULTS.host),
    dbPath: String(overrides.dbPath ?? env.LLM30_DB_PATH ?? DEFAULTS.dbPath),
    appOrigin: String(overrides.appOrigin ?? env.APP_ORIGIN ?? DEFAULTS.appOrigin).replace(/\/$/, ''),
    cookieSecure: overrides.cookieSecure ?? parseBool(env.COOKIE_SECURE, DEFAULTS.cookieSecure),
    sessionDays: Number(overrides.sessionDays ?? env.SESSION_DAYS ?? DEFAULTS.sessionDays),
    magicLinkTtlMinutes: Number(overrides.magicLinkTtlMinutes ?? env.MAGIC_LINK_TTL_MINUTES ?? DEFAULTS.magicLinkTtlMinutes),
    allowedEmails: overrides.allowedEmails ?? parseAllowedEmails(env.ALLOWED_EMAILS),
    mailTransport: mailTransport === 'memory' ? 'memory' : 'smtp',
    smtpUrl: String(overrides.smtpUrl ?? env.SMTP_URL ?? DEFAULTS.smtpUrl),
    mailFrom: String(overrides.mailFrom ?? env.MAIL_FROM ?? DEFAULTS.mailFrom),
    staticHtmlPath: String(overrides.staticHtmlPath ?? env.STATIC_HTML_PATH ?? DEFAULTS.staticHtmlPath),
    bodyLimitBytes: Number(overrides.bodyLimitBytes ?? DEFAULTS.bodyLimitBytes),
    noteMaxChars: Number(overrides.noteMaxChars ?? DEFAULTS.noteMaxChars),
    minDayId: DEFAULTS.minDayId,
    maxDayId: DEFAULTS.maxDayId
  };
}

export function mailConfigured(config) {
  if (config.mailTransport === 'memory') return true;
  return Boolean(config.smtpUrl && config.mailFrom);
}
