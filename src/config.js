const path = require('node:path');
const crypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');

function loadConfig(overrides = {}) {
  const port = Number(overrides.port ?? process.env.PORT ?? 3100);
  const proxyPort = overrides.proxyPort !== undefined ? overrides.proxyPort : Number(process.env.HOTSPOT_PROXY_PORT ?? 3128);
  const host = overrides.host ?? process.env.HOST ?? '0.0.0.0';
  const dataDir = overrides.dataDir ?? process.env.DATA_DIR ?? path.join(ROOT_DIR, 'data');
  const uploadDir = overrides.uploadDir ?? process.env.UPLOAD_DIR ?? path.join(ROOT_DIR, 'uploads');
  const dbPath = overrides.dbPath ?? process.env.DB_PATH ?? path.join(dataDir, 'hotel-portal.db');

  return {
    port,
    proxyPort,
    host,
    rootDir: ROOT_DIR,
    publicDir: path.join(ROOT_DIR, 'public'),
    dataDir,
    uploadDir,
    dbPath,
    sessionSecret: overrides.sessionSecret ?? process.env.SESSION_SECRET ?? crypto.createHash('sha256').update(ROOT_DIR + ':hotel-portal-secret').digest('hex'),
    defaultAdminUser: process.env.ADMIN_USER || 'admin',
    defaultAdminPass: process.env.ADMIN_PASS || 'hotel2026',
    portalHost: process.env.PORTAL_HOST || '',
    mikrotik: {
      mode: process.env.MIKROTIK_MODE || 'simulation', // 'simulation' | 'mikrotik-api' | 'mikrotik-chap'
      routerUrl: process.env.MIKROTIK_API_URL || 'http://192.168.88.1',
      apiUser: process.env.MIKROTIK_API_USER || 'portal-api',
      apiPass: process.env.MIKROTIK_API_PASS || '',
      hotspotServer: process.env.MIKROTIK_HOTSPOT_SERVER || 'hotspot1',
      walledGardenHosts: (process.env.WALLED_GARDEN_HOSTS || 'menu.hotel.local,wifi.hotel.local,192.168.88.10').split(',').map((s) => s.trim()).filter(Boolean)
    }
  };
}

module.exports = { loadConfig, ROOT_DIR };
