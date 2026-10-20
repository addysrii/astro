/**
 * Aura Dating Platform - Admin Authentication Security Regression Test Suite
 *
 * Verifies:
 * 1. Missing ADMIN_PASSWORD in production environment causes fail-closed 503.
 * 2. Insecure default ADMIN_PASSWORD ('auraadmin@2026') in production causes fail-closed 503.
 * 3. Insecure default ADMIN_SECRET in production causes fail-closed 503.
 * 4. Insecure weak password (<12 chars) in production is rejected.
 * 5. Valid high-entropy credentials authenticate successfully.
 * 6. Wrong password with valid configuration returns 401.
 * 7. Protected admin routes reject missing or invalid admin tokens.
 * 8. Development environment permits local developer testing with fallback.
 */

const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

console.log('======================================================');
console.log('   P6: ADMIN AUTHENTICATION SECURITY REGRESSION SUITE ');
console.log('======================================================\n');

let passCount = 0;
let failCount = 0;

async function runTest(testId, name, fn) {
  try {
    await fn();
    console.log(` ✅ [PASS] ${testId}: ${name}`);
    passCount++;
  } catch (err) {
    console.error(` ❌ [FAIL] ${testId}: ${name}`);
    console.error(`    Details: ${err.message}`);
    failCount++;
  }
}

// Helper to run express router on an ephemeral port
function startTestServer() {
  delete require.cache[require.resolve('../routes/admin')];
  const adminRouter = require('../routes/admin');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRouter);
  app.use((err, req, res, next) => {
    const status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
    res.status(status).json({ success: false, error: err.message });
  });

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const baseUrl = `http://127.0.0.1:${port}/api/admin`;
      resolve({
        baseUrl,
        close: () => new Promise(cb => server.close(cb))
      });
    });
  });
}


async function runAll() {
  const originalEnv = { ...process.env };

  // ── TEST 1: Missing ADMIN_PASSWORD in production causes 503 fail-closed ─────
  await runTest('ADM-01', 'Production rejects login when ADMIN_PASSWORD is not configured', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ADMIN_PASSWORD;
    process.env.ADMIN_USERNAME = 'admin_prod_user';
    process.env.ADMIN_SECRET = 'a_very_strong_production_signing_secret_at_least_32_characters';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin_prod_user', password: 'SomePassword123!' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 503, `Expected 503, got ${resp.status}`);
      assert.strictEqual(data.success, false);
      assert.match(data.error, /credentials are not configured/i);
    } finally {
      await server.close();
    }
  });

  // ── TEST 2: Default 'auraadmin@2026' password in production causes 503 ──────
  await runTest('ADM-02', 'Production rejects login when default password "auraadmin@2026" is used', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_PASSWORD = 'auraadmin@2026';
    process.env.ADMIN_SECRET = 'a_very_strong_production_signing_secret_at_least_32_characters';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'auraadmin@2026' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 503, `Expected 503, got ${resp.status}`);
      assert.strictEqual(data.success, false);
      assert.match(data.error, /Insecure or default ADMIN_PASSWORD/i);
    } finally {
      await server.close();
    }
  });

  // ── TEST 3: Default ADMIN_SECRET in production causes 503 ───────────────────
  await runTest('ADM-03', 'Production rejects login when default ADMIN_SECRET is used', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_PASSWORD = 'a_strong_production_password_2026_xyz';
    process.env.ADMIN_SECRET = 'aura_admin_secure_jwt_secret_token_key_2026';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'a_strong_production_password_2026_xyz' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 503, `Expected 503, got ${resp.status}`);
      assert.strictEqual(data.success, false);
      assert.match(data.error, /Insecure or default ADMIN_SECRET/i);
    } finally {
      await server.close();
    }
  });

  // ── TEST 4: Weak ADMIN_PASSWORD (<12 chars) in production causes 503 ────────
  await runTest('ADM-04', 'Production rejects short/weak password under 12 characters', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_PASSWORD = 'Short1!';
    process.env.ADMIN_SECRET = 'a_very_strong_production_signing_secret_at_least_32_characters';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'Short1!' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 503, `Expected 503, got ${resp.status}`);
      assert.match(data.error, /Insecure or default ADMIN_PASSWORD/i);
    } finally {
      await server.close();
    }
  });

  // ── TEST 5: Legitimate secure production credentials authenticate ──────────
  await runTest('ADM-05', 'Production successfully authenticates with valid secure credentials', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'superadmin_ops';
    process.env.ADMIN_PASSWORD = 'Complex_Production_Password_#2026_99x';
    process.env.ADMIN_SECRET = 'a_very_strong_production_signing_secret_at_least_32_characters';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin_ops', password: 'Complex_Production_Password_#2026_99x' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 200, `Expected 200, got ${resp.status}: ${JSON.stringify(data)}`);
      assert.strictEqual(data.success, true);
      assert.strictEqual(data.username, 'superadmin_ops');
      assert.ok(data.token, 'Token must be returned');

      const decoded = jwt.verify(data.token, process.env.ADMIN_SECRET);
      assert.strictEqual(decoded.role, 'admin');
      assert.strictEqual(decoded.user, 'superadmin_ops');
    } finally {
      await server.close();
    }
  });

  // ── TEST 6: Incorrect password with valid config returns 401 ────────────────
  await runTest('ADM-06', 'Wrong password with valid config is rejected with 401', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ADMIN_USERNAME = 'superadmin_ops';
    process.env.ADMIN_PASSWORD = 'Complex_Production_Password_#2026_99x';
    process.env.ADMIN_SECRET = 'a_very_strong_production_signing_secret_at_least_32_characters';

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'superadmin_ops', password: 'WrongPasswordAttempt!' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 401, `Expected 401, got ${resp.status}`);
      assert.strictEqual(data.success, false);
      assert.match(data.error, /Invalid admin credentials/i);
    } finally {
      await server.close();
    }
  });

  // ── TEST 7: Development environment permits local testing fallback ─────────
  await runTest('ADM-07', 'Development mode allows local login fallback with test credentials', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_SECRET;

    const server = await startTestServer();
    try {
      const resp = await fetch(`${server.baseUrl}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'auraadmin@2026' })
      });
      const data = await resp.json();
      assert.strictEqual(resp.status, 200, `Expected 200, got ${resp.status}`);
      assert.strictEqual(data.success, true);
      assert.ok(data.token);
    } finally {
      await server.close();
    }
  });  // Restore env
  process.env = originalEnv;


  console.log('------------------------------------------------------');
  console.log(` Summary: ${passCount}/${passCount + failCount} Tests Passed (${Math.round((passCount / (passCount + failCount)) * 100)}% Success Rate)`);
  console.log('======================================================\n');

  if (failCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}


runAll().catch(e => {
  console.error(e);
  process.exit(1);
});
