const fs = require('fs');
const path = require('path');

function createTestEnv(testName) {
  const tmpDir = path.resolve(process.cwd(), 'data', `test-${testName}-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  process.env.NODE_ENV = 'test';
  process.env.DISABLE_TEST_RATE_LIMIT = 'true';
  process.env.PORT = '0';
  process.env.DATABASE_PATH = path.join(tmpDir, 'settlo.sqlite');
  process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
  process.env.PRIVATE_UPLOAD_DIR = path.join(tmpDir, 'private_uploads');
  process.env.SESSION_SECRET = 'test-only-settlo-session-secret-minimum-32-chars';
  process.env.ADMIN_EMAIL = 'admin-test@settlo.local';
  process.env.ADMIN_PASSWORD = 'InitialAdminPass!2026';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123';
  return tmpDir;
}

class TestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.sessionCsrf = null;
  }

  getCookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
  }

  absorbSetCookies(headers) {
    const raw = headers.getSetCookie ? headers.getSetCookie() : [];
    for (const line of raw) {
      const firstPart = line.split(';')[0];
      const eq = firstPart.indexOf('=');
      if (eq > 0) {
        const k = firstPart.slice(0, eq).trim();
        const v = decodeURIComponent(firstPart.slice(eq + 1).trim());
        if (v === '' || line.includes('Max-Age=0')) this.cookies.delete(k);
        else this.cookies.set(k, v);
      }
    }
  }

  async ensureCsrf() {
    if (!this.cookies.has('settlo_csrf')) {
      await this.request('GET', '/api/auth/me');
    }
  }

  async request(method, reqPath, body = undefined, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    const cookieStr = this.getCookieHeader();
    if (cookieStr) headers['Cookie'] = cookieStr;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) {
      const csrf = this.cookies.get('settlo_csrf');
      if (csrf && !Object.prototype.hasOwnProperty.call(extraHeaders, 'X-CSRF-Token')) {
        headers['X-CSRF-Token'] = csrf;
      }
      if (this.sessionCsrf) headers['X-Session-CSRF'] = this.sessionCsrf;
    }

    let payload = body;
    if (body && !(body instanceof FormData) && typeof body !== 'string' && !Buffer.isBuffer(body)) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const resp = await fetch(`${this.baseUrl}${reqPath}`, {
      method,
      headers,
      body: payload,
      redirect: 'manual',
    });

    this.absorbSetCookies(resp.headers);
    const ct = resp.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await resp.json() : await resp.text();
    if (data && typeof data === 'object' && data.sessionCsrf) {
      this.sessionCsrf = data.sessionCsrf;
    }
    return { status: resp.status, headers: resp.headers, data };
  }
}

// Minimal valid 1x1 PNG buffer
const TINY_PNG_BUFFER = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex'
);

// Minimal valid PDF buffer
const TINY_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'utf8');

module.exports = {
  createTestEnv,
  TestClient,
  TINY_PNG_BUFFER,
  TINY_PDF_BUFFER,
};
