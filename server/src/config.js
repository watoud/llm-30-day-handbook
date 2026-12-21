const DEFAULTS = {
  port: 8787,
  host: '127.0.0.1',
  dbPath: './data/notes.sqlite',
  appOrigin: 'http://127.0.0.1:8787',
  sessionDays: 30,
  magicLinkTtlMinutes: 15,
  allowedEmails: [],
  mailTransport: 'smtp',
  smtpUrl: '',
  mailFrom: '',
  staticHtmlPath: '',
  bodyLimitBytes: 2 * 1024 * 1024,
  stateMaxBytes: 1024 * 1024,
  syncCodeHash: '',
  noteMaxChars: 16000,
  minDayId: 1,
  maxDayId: 30
};

function envValue(env, key) {
  if (env == null) return undefined;
  const value = env[key];
  if (value === undefined || value === null) return undefined;
  return String(value).trim() === '' ? undefined : value;
}

function pick(overrides, env, key, envKey) {
  if (overrides[key] !== undefined && overrides[key] !== null) return overrides[key];
  return envValue(env, envKey);
}

function parseBool(value, label) {
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  throw new Error(`Invalid ${label}: expected a boolean value (true/false)`);
}

function parsePort(value) {
  const port = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('Invalid PORT: expected an integer between 0 and 65535');
  }
  return port;
}

function parsePositiveNumber(value, label) {
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`Invalid ${label}: expected a positive number`);
  }
  return number;
}

function parsePositiveInteger(value, label) {
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`Invalid ${label}: expected a positive integer`);
  }
  return number;
}

function parseAppOrigin(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch (_) {
    throw new Error('Invalid APP_ORIGIN: expected an absolute http(s) origin');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Invalid APP_ORIGIN: expected an absolute http(s) origin');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Invalid APP_ORIGIN: expected an origin without path, query, hash, or credentials');
  }
  return url.origin;
}

function parseSyncCodeHash(value) {
  const hash = value == null ? '' : String(value).trim();
  if (!hash) return '';
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error('Invalid SYNC_CODE_HASH: expected 64 lowercase hex characters or empty');
  }
  return hash;
}

function parseAllowedEmails(value) {
  if (!value || !String(value).trim()) return [];
  return String(value)
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(env = process.env, overrides = {}) {
  const appOrigin = parseAppOrigin(pick(overrides, env, 'appOrigin', 'APP_ORIGIN') ?? DEFAULTS.appOrigin);

  const rawCookieSecure = overrides.cookieSecure !== undefined && overrides.cookieSecure !== null
    ? overrides.cookieSecure
    : envValue(env, 'COOKIE_SECURE');
  const cookieSecure = rawCookieSecure === undefined
    ? appOrigin.startsWith('https://')
    : (typeof rawCookieSecure === 'boolean' ? rawCookieSecure : parseBool(rawCookieSecure, 'COOKIE_SECURE'));

  const rawMailTransport = pick(overrides, env, 'mailTransport', 'MAIL_TRANSPORT') ?? DEFAULTS.mailTransport;
  const mailTransport = String(rawMailTransport).trim().toLowerCase();
  if (mailTransport !== 'smtp' && mailTransport !== 'memory') {
    throw new Error('Invalid MAIL_TRANSPORT: expected "smtp" or "memory"');
  }

  const allowedEmails = overrides.allowedEmails != null
    ? overrides.allowedEmails
    : parseAllowedEmails(envValue(env, 'ALLOWED_EMAILS'));
  if (!Array.isArray(allowedEmails) || allowedEmails.some(item => typeof item !== 'string')) {
    throw new Error('Invalid ALLOWED_EMAILS: expected a list of email strings');
  }

  const portValue = pick(overrides, env, 'port', 'PORT') ?? DEFAULTS.port;
  const sessionDaysValue = pick(overrides, env, 'sessionDays', 'SESSION_DAYS') ?? DEFAULTS.sessionDays;
  const ttlValue = pick(overrides, env, 'magicLinkTtlMinutes', 'MAGIC_LINK_TTL_MINUTES') ?? DEFAULTS.magicLinkTtlMinutes;
  const bodyLimitValue = pick(overrides, env, 'bodyLimitBytes', 'BODY_LIMIT_BYTES') ?? DEFAULTS.bodyLimitBytes;
  const stateMaxValue = pick(overrides, env, 'stateMaxBytes', 'STATE_MAX_BYTES') ?? DEFAULTS.stateMaxBytes;
  const noteMaxValue = pick(overrides, env, 'noteMaxChars', 'NOTE_MAX_CHARS') ?? DEFAULTS.noteMaxChars;
  const syncCodeHash = parseSyncCodeHash(pick(overrides, env, 'syncCodeHash', 'SYNC_CODE_HASH') ?? DEFAULTS.syncCodeHash);
  const bodyLimitBytes = parsePositiveInteger(bodyLimitValue, 'BODY_LIMIT_BYTES');
  const stateMaxBytes = parsePositiveInteger(stateMaxValue, 'STATE_MAX_BYTES');
  if (stateMaxBytes > bodyLimitBytes) {
    throw new Error('Invalid STATE_MAX_BYTES: must not exceed BODY_LIMIT_BYTES');
  }

  return {
    port: parsePort(portValue),
    host: String(overrides.host ?? envValue(env, 'HOST') ?? DEFAULTS.host),
    dbPath: String(overrides.dbPath ?? envValue(env, 'LLM30_DB_PATH') ?? DEFAULTS.dbPath),
    appOrigin,
    cookieSecure,
    sessionDays: parsePositiveNumber(sessionDaysValue, 'SESSION_DAYS'),
    magicLinkTtlMinutes: parsePositiveNumber(ttlValue, 'MAGIC_LINK_TTL_MINUTES'),
    allowedEmails: allowedEmails.map(item => item.trim().toLowerCase()).filter(Boolean),
    mailTransport,
    smtpUrl: String(overrides.smtpUrl ?? envValue(env, 'SMTP_URL') ?? DEFAULTS.smtpUrl),
    mailFrom: String(overrides.mailFrom ?? envValue(env, 'MAIL_FROM') ?? DEFAULTS.mailFrom),
    staticHtmlPath: String(overrides.staticHtmlPath ?? envValue(env, 'STATIC_HTML_PATH') ?? DEFAULTS.staticHtmlPath),
    bodyLimitBytes,
    stateMaxBytes,
    syncCodeHash,
    noteMaxChars: parsePositiveInteger(noteMaxValue, 'NOTE_MAX_CHARS'),
    minDayId: DEFAULTS.minDayId,
    maxDayId: DEFAULTS.maxDayId
  };
}

export function mailConfigured(config) {
  if (config.mailTransport === 'memory') return true;
  return Boolean(config.smtpUrl && config.mailFrom);
}
