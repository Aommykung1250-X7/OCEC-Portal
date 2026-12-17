import { BlockList, isIP } from 'node:net';

export function trustedProxyAddresses(value = process.env.TRUSTED_PROXY_CIDRS) {
  if (!value?.trim()) return [];
  const entries = value.split(',').map(entry => entry.trim());
  for (const entry of entries) {
    const [address, prefix, ...extra] = entry.split('/');
    const family = isIP(address);
    const maxBits = family === 4 ? 32 : 128;
    if (!family || extra.length || (prefix !== undefined && (!/^[1-9]\d*$/.test(prefix) || Number(prefix) > maxBits))) {
      throw new Error('TRUSTED_PROXY_CIDRS must list specific IP addresses or nonzero CIDR ranges');
    }
  }
  return entries;
}

const privatePeers = new BlockList();
privatePeers.addSubnet('100.64.0.0', 10);
privatePeers.addSubnet('10.0.0.0', 8);
privatePeers.addSubnet('172.16.0.0', 12);
privatePeers.addSubnet('192.168.0.0', 16);
privatePeers.addSubnet('fc00::', 7, 'ipv6');

function railwayPeer(address, hop) {
  return hop === 0 && privatePeers.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

// Railway rewrites X-Forwarded-For on public ingress. Only opt in when
// direct TCP access is disabled and all private peers are trusted.
export function proxyPolicy(env = process.env) {
  const addresses = trustedProxyAddresses(env.TRUSTED_PROXY_CIDRS ?? '');
  if (addresses.length) return addresses;
  if (env.RAILWAY_TRUST_EDGE === 'true' && env.RAILWAY_PUBLIC_DOMAIN
      && URL.parse(env.APP_ORIGIN)?.origin === 'https://' + env.RAILWAY_PUBLIC_DOMAIN) return railwayPeer;
  return false;
}

export function useSecureCookies() {
  return process.env.NODE_ENV === 'production' || URL.parse(process.env.APP_ORIGIN)?.protocol === 'https:';
}

function parseHttpOrigin(rawValue, envName, { requireHttps = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawValue || ''));
  } catch {
    return `${envName} must be a valid URL`;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return `${envName} must use http or https`;
  if (requireHttps && parsed.protocol !== 'https:') return `${envName} must use https in production`;
  if (parsed.username || parsed.password) return `${envName} must not embed credentials`;
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return `${envName} must be an origin without path, query, or hash`;
  return null;
}

function parseCallbackUrl(rawValue, envName, expectedOrigin) {
  let parsed;
  try {
    parsed = new URL(String(rawValue || ''));
  } catch {
    return `${envName} must be a valid URL`;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return `${envName} must use http or https`;
  if (parsed.username || parsed.password) return `${envName} must not embed credentials`;
  if (expectedOrigin && parsed.origin !== expectedOrigin) return `${envName} origin must match APP_ORIGIN`;
  return null;
}

function parseDatabaseUrl(rawValue) {
  let parsed;
  try {
    parsed = new URL(String(rawValue || ''));
  } catch {
    return 'DATABASE_URL must be a valid PostgreSQL URL';
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
    return 'DATABASE_URL must use postgres:// or postgresql:// with a hostname';
  }
  return null;
}

function parseEncryptionKey(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return 'GOOGLE_INTEGRATION_ENCRYPTION_KEY is required';
  const decoded = Buffer.from(text, 'base64');
  if (decoded.length !== 32) return 'GOOGLE_INTEGRATION_ENCRYPTION_KEY must be a base64-encoded 32-byte key';
  return null;
}

/**
 * Validate required runtime configuration at process startup without ever
 * exposing secret values in error messages or logs.
 */
export function validateStartupConfig(env = process.env) {
  const errors = [];
  const isProduction = env.NODE_ENV === 'production';
  const isTest = env.NODE_ENV === 'test';
  const mockOAuth = env.GOOGLE_OAUTH_MODE === 'mock';

  const portValue = env.PORT == null || env.PORT === '' ? 3001 : Number(env.PORT);
  if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
    errors.push('PORT must be an integer between 1 and 65535');
  }

  if (mockOAuth && !isTest) {
    errors.push('GOOGLE_OAUTH_MODE=mock is forbidden outside test mode');
  }

  if (!env.DATABASE_URL) {
    errors.push('DATABASE_URL is required');
  } else {
    const dbError = parseDatabaseUrl(env.DATABASE_URL);
    if (dbError) errors.push(dbError);
  }

  let normalizedOrigin = null;
  if (env.APP_ORIGIN) {
    const originError = parseHttpOrigin(env.APP_ORIGIN, 'APP_ORIGIN', { requireHttps: isProduction });
    if (originError) errors.push(originError);
    else normalizedOrigin = new URL(env.APP_ORIGIN).origin;
  } else if (isProduction) {
    errors.push('APP_ORIGIN is required in production');
  }

  if (env.GOOGLE_INTEGRATION_ENCRYPTION_KEY || isProduction) {
    const keyError = parseEncryptionKey(env.GOOGLE_INTEGRATION_ENCRYPTION_KEY);
    if (keyError) errors.push(keyError);
  }
  if (env.PORTAL_STAGED_UPLOADS_ENABLED === 'true' && !(isTest && env.PORTAL_BUCKET_MOCK_DIR)) {
    const bucketKeys = [
      ['PORTAL_BUCKET_ENDPOINT', 'AWS_ENDPOINT_URL'],
      ['PORTAL_BUCKET_NAME', 'AWS_S3_BUCKET_NAME'],
      ['PORTAL_BUCKET_ACCESS_KEY_ID', 'AWS_ACCESS_KEY_ID'],
      ['PORTAL_BUCKET_SECRET_ACCESS_KEY', 'AWS_SECRET_ACCESS_KEY'],
    ];
    for (const [key, alias] of bucketKeys) {
      if (!env[key] && !env[alias]) errors.push(`${key} is required when staged uploads are enabled`);
    }
  }

  if (isProduction) {
    const requiredProd = [
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'GOOGLE_REDIRECT_URI',
      'ADMIN_EMAILS',
    ];
    for (const key of requiredProd) {
      if (!String(env[key] || '').trim()) errors.push(`${key} is required in production`);
    }
    if (env.GOOGLE_REDIRECT_URI) {
      const redirectError = parseCallbackUrl(env.GOOGLE_REDIRECT_URI, 'GOOGLE_REDIRECT_URI', normalizedOrigin);
      if (redirectError) errors.push(redirectError);
    }
    if (env.GOOGLE_INTEGRATION_REDIRECT_URI) {
      const workspaceRedirectError = parseCallbackUrl(env.GOOGLE_INTEGRATION_REDIRECT_URI, 'GOOGLE_INTEGRATION_REDIRECT_URI', normalizedOrigin);
      if (workspaceRedirectError) errors.push(workspaceRedirectError);
    }
    const adminEmails = String(env.ADMIN_EMAILS || '').split(',').map((item) => item.trim()).filter(Boolean);
    if (!adminEmails.length) errors.push('ADMIN_EMAILS must contain at least one administrator email');
  }

  if (errors.length) {
    const error = new Error(`Invalid startup configuration: ${errors.join('; ')}`);
    error.code = 'INVALID_STARTUP_CONFIG';
    error.issues = errors;
    throw error;
  }

  return {
    port: portValue,
    host: env.HOST || '0.0.0.0',
    nodeEnv: env.NODE_ENV || 'development',
    hasAppOrigin: Boolean(normalizedOrigin),
    mockOAuth,
  };
}
