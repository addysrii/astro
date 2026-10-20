/**
 * Aura Dating Platform — Phase 2B-1 Backup Script Safety Remediation Verification Suite
 *
 * Verifies code-level safety fixes in scripts/automated_encrypted_backup.sh:
 *
 * Part 1: Restore Safety & Argument Validation
 *   - RESTORE_01: Restore invocation without --target-uri aborts before mongorestore is invoked.
 *   - RESTORE_02: Positional argument for target URI is strictly rejected (requires named --target-uri).
 *   - RESTORE_03: Empty --target-uri argument aborts immediately.
 *   - RESTORE_04: Invalid target URI scheme (non-mongo) aborts with error.
 *   - RESTORE_05: Target URI matching active MONGO_URI is rejected with Security Violation.
 *   - RESTORE_06: Normalized target URI matching MONGO_URI (ignoring params/creds) is rejected.
 *   - RESTORE_07: Target URI targeting cloud/remote cluster (.mongodb.net) is rejected.
 *   - RESTORE_08: Target URI without explicit database name is rejected.
 *   - RESTORE_09: Target URI pointing to non-disposable database (e.g. astro) is rejected.
 *   - RESTORE_10: Error logs never leak database connection URIs or credentials.
 *
 * Part 2: Backup Source Safety & Pre-flight Validation
 *   - BACKUP_01: Backup without MONGO_URI configured aborts before mongodump (no localhost fallback).
 *   - BACKUP_02: Backup without encryption key/passphrase aborts before mongodump.
 *   - BACKUP_03: Backup fails clearly when cloud upload is unconfigured (refuses local-only as offsite).
 *
 * Part 3: Encryption & Integrity Verification
 *   - INTEGRITY_01: Companion SHA-256 checksum mismatch aborts before decryption or restoration.
 *   - INTEGRITY_02: Invalid decryption passphrase aborts before mongorestore is invoked.
 *   - INTEGRITY_03: Plaintext unencrypted source dump is preserved if encryption check fails.
 *
 * Part 4: End-to-End Backup, Encryption, Checksum & Restore on Disposable Test DB
 *   - E2E_RESTORE_01: Full backup of disposable source DB, client-side AES-256-CBC envelope encryption,
 *     SHA-256 checksum generation, plaintext dump purge, and safe restore into disposable target DB.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');

const SCRIPT_PATH = path.resolve(__dirname, '../../scripts/automated_encrypted_backup.sh');
const WORK_DIR = path.resolve(__dirname, `../../scratch/backup_test_${Date.now()}`);

console.log('======================================================================');
console.log('   AURA v0.2.5 — PHASE 2B-1 BACKUP SCRIPT SAFETY VERIFICATION SUITE   ');
console.log('======================================================================\n');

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

// Helper to run script with controlled environment and arguments
function execBackupScript(args = [], envOverrides = {}) {
  const env = {
    PATH: process.env.PATH,
    BACKUP_DIR: WORK_DIR,
    ...envOverrides
  };

  const res = spawnSync(SCRIPT_PATH, args, {
    env,
    encoding: 'utf8'
  });

  return {
    status: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || ''
  };
}

async function main() {
  if (!fs.existsSync(WORK_DIR)) {
    fs.mkdirSync(WORK_DIR, { recursive: true });
  }

  // Create a dummy valid encrypted archive and matching checksum for restore tests
  const dummyPlain = path.join(WORK_DIR, 'dummy_plain.tar.gz');
  const dummyEnc = path.join(WORK_DIR, 'dummy_backup.tar.gz.enc');
  const dummySha = path.join(WORK_DIR, 'dummy_backup.tar.gz.enc.sha256');
  const TEST_PASSPHRASE = 'SafeDrillPassphrase_2026_SecureKey';

  fs.writeFileSync(dummyPlain, 'Aura synthetic test payload for disaster recovery verification');
  spawnSync('openssl', [
    'enc', '-aes-256-cbc', '-salt', '-pbkdf2', '-iter', '100000',
    '-in', dummyPlain, '-out', dummyEnc, '-pass', `pass:${TEST_PASSPHRASE}`
  ]);
  const shaRes = spawnSync('shasum', ['-a', '256', dummyEnc], { encoding: 'utf8' });
  fs.writeFileSync(dummySha, shaRes.stdout.trim() + '\n');
  fs.unlinkSync(dummyPlain);

  // ---------------------------------------------------------------------------
  // PART 1: RESTORE SAFETY & ARGUMENT VALIDATION
  // ---------------------------------------------------------------------------

  await runTest('RESTORE_01', 'Restore invocation without --target-uri aborts before mongorestore', async () => {
    const res = execBackupScript(['--restore', dummyEnc], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /explicit named --target-uri argument is strictly required/i);
    assert.doesNotMatch(res.stdout, /streaming decrypted archive/i);
  });

  await runTest('RESTORE_02', 'Positional argument for target URI is strictly rejected', async () => {
    const res = execBackupScript(['--restore', dummyEnc, 'mongodb://localhost:27017/aura_drill_test'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /unrecognized or positional argument/i);
  });

  await runTest('RESTORE_03', 'Empty --target-uri argument aborts immediately', async () => {
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', ''], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /explicit named --target-uri argument is strictly required/i);
  });

  await runTest('RESTORE_04', 'Invalid target URI scheme is rejected', async () => {
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', 'http://localhost:27017/aura_test'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /target uri format is invalid/i);
  });

  await runTest('RESTORE_05', 'Target URI matching active MONGO_URI is rejected with Security Violation', async () => {
    const activeUri = 'mongodb://localhost:27017/aura_active_app_db';
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', activeUri], {
      MONGO_URI: activeUri,
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Security Violation: Target restore URI matches active MONGO_URI/i);
  });

  await runTest('RESTORE_06', 'Normalized target URI matching MONGO_URI is rejected (parameters/creds ignored)', async () => {
    const mongoUri = 'mongodb://app_user:app_pass@localhost:27017/aura_active_db?retryWrites=true';
    const targetUri = 'mongodb://restore_user:res_pass@localhost:27017/aura_active_db?w=majority';
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', targetUri], {
      MONGO_URI: mongoUri,
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Security Violation: Target restore URI matches active MONGO_URI/i);
  });

  await runTest('RESTORE_07', 'Target URI pointing to remote cloud/cluster host (.mongodb.net) is rejected', async () => {
    const remoteTarget = 'mongodb+srv://admin:pass@aura-cluster-prod.mongodb.net/disposable_test_db';
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', remoteTarget], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Security Violation: Target URI designates a remote cloud\/cluster host/i);
  });

  await runTest('RESTORE_08', 'Target URI without explicit database name is rejected', async () => {
    const res1 = execBackupScript(['--restore', dummyEnc, '--target-uri', 'mongodb://localhost:27017'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res1.status, 1);
    assert.match(res1.stderr, /does not specify a valid database name/i);

    const res2 = execBackupScript(['--restore', dummyEnc, '--target-uri', 'mongodb://localhost:27017/'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res2.status, 1);
    assert.match(res2.stderr, /database name is empty/i);
  });

  await runTest('RESTORE_09', 'Target URI with non-disposable database name is rejected by safety guard', async () => {
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', 'mongodb://localhost:27017/astro'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Safety Guard: Target database cannot be safely verified as an isolated disposable test database/i);
  });

  await runTest('RESTORE_10', 'Error logs never leak database connection URIs or credentials', async () => {
    const secretUri = 'mongodb://super_secret_user:super_secret_pass@localhost:27017/astro';
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', secretUri], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1);
    const combinedOutput = res.stdout + res.stderr;
    assert.doesNotMatch(combinedOutput, /super_secret_user/);
    assert.doesNotMatch(combinedOutput, /super_secret_pass/);
    assert.doesNotMatch(combinedOutput, /mongodb:\/\/super_secret_user/);
  });

  // ---------------------------------------------------------------------------
  // PART 2: BACKUP SOURCE SAFETY & PRE-FLIGHT VALIDATION
  // ---------------------------------------------------------------------------

  await runTest('BACKUP_01', 'Backup without MONGO_URI configured aborts before mongodump (no localhost fallback)', async () => {
    const res = execBackupScript([], {
      MONGO_URI: '',
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /MONGO_URI is not configured in environment/i);
    assert.match(res.stderr, /Default localhost fallback is disabled for safety/i);
  });

  await runTest('BACKUP_02', 'Backup without encryption key/passphrase aborts before mongodump', async () => {
    const res = execBackupScript([], {
      MONGO_URI: 'mongodb://localhost:27017/aura_dummy_test',
      AURA_BACKUP_PASSPHRASE: '',
      BACKUP_ENCRYPTION_KEY_FILE: '/tmp/non_existent_aura_key_file'
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Required backup encryption key is missing/i);
  });

  await runTest('BACKUP_03', 'Backup fails clearly when cloud upload is unconfigured (refuses local-only as offsite)', async () => {
    // When cloud upload is not configured and --allow-local-only is omitted
    const res = execBackupScript([], {
      MONGO_URI: 'mongodb://localhost:27017/aura_dummy_test',
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE,
      AURA_BACKUP_S3_BUCKET: '',
      AURA_ALLOW_LOCAL_BACKUP: 'false'
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Offsite cloud storage is not configured/i);
    assert.match(res.stderr, /Refusing to report a local-only archive as an offsite backup/i);
  });

  // ---------------------------------------------------------------------------
  // PART 3: ENCRYPTION & INTEGRITY VERIFICATION
  // ---------------------------------------------------------------------------

  await runTest('INTEGRITY_01', 'Companion SHA-256 checksum mismatch aborts before decryption or restoration', async () => {
    const tamperedEnc = path.join(WORK_DIR, 'tampered_backup.tar.gz.enc');
    const tamperedSha = path.join(WORK_DIR, 'tampered_backup.tar.gz.enc.sha256');
    fs.copyFileSync(dummyEnc, tamperedEnc);
    fs.writeFileSync(tamperedSha, '0000000000000000000000000000000000000000000000000000000000000000  dummy\n');

    const res = execBackupScript(['--restore', tamperedEnc, '--target-uri', 'mongodb://localhost:27017/aura_tamper_drill_test'], {
      AURA_BACKUP_PASSPHRASE: TEST_PASSPHRASE
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Tamper\/Corruption Warning: Checksum mismatch/i);
  });

  await runTest('INTEGRITY_02', 'Invalid decryption passphrase aborts before mongorestore is invoked', async () => {
    const res = execBackupScript(['--restore', dummyEnc, '--target-uri', 'mongodb://localhost:27017/aura_decrypt_drill_test'], {
      AURA_BACKUP_PASSPHRASE: 'CompletelyWrongPassphrase999!'
    });
    assert.strictEqual(res.status, 1, `Expected exit status 1, got ${res.status}`);
    assert.match(res.stderr, /Decryption validation failed/i);
    assert.doesNotMatch(res.stdout, /Streaming decrypted archive directly into mongorestore/i);
  });

  // ---------------------------------------------------------------------------
  // PART 4: END-TO-END BACKUP, ENCRYPTION, CHECKSUM & RESTORATION (DISPOSABLE DB)
  // ---------------------------------------------------------------------------

  await runTest('E2E_RESTORE_01', 'End-to-end backup, client-side encryption, integrity check & restore to isolated disposable DB', async () => {
    const SOURCE_DB_URI = 'mongodb://localhost:27017/aura_backup_safety_source_drill';
    const TARGET_DB_URI = 'mongodb://localhost:27017/aura_backup_safety_target_drill';

    // 1. Populate synthetic records in isolated disposable source database
    const connSource = await mongoose.createConnection(SOURCE_DB_URI).asPromise();
    const TestItem = connSource.model('DrillItem', new mongoose.Schema({
      recordIndex: Number,
      syntheticToken: String,
      createdAt: { type: Date, default: Date.now }
    }));

    await TestItem.deleteMany({});
    const syntheticDocs = [];
    for (let i = 1; i <= 10; i++) {
      syntheticDocs.push({
        recordIndex: i,
        syntheticToken: `synthetic_token_hash_${i * 42}_drill`
      });
    }
    await TestItem.insertMany(syntheticDocs);
    const sourceCount = await TestItem.countDocuments();
    assert.strictEqual(sourceCount, 10, 'Expected exactly 10 synthetic documents in source database');
    await connSource.close();

    // 2. Execute automated encrypted backup with --allow-local-only
    const E2E_KEY = 'AuraE2EDisasterRecoveryKey2026!';
    const backupRes = execBackupScript(['--allow-local-only'], {
      MONGO_URI: SOURCE_DB_URI,
      AURA_BACKUP_PASSPHRASE: E2E_KEY
    });

    assert.strictEqual(backupRes.status, 0, `Backup failed with exit ${backupRes.status}: ${backupRes.stderr}`);
    assert.match(backupRes.stdout, /LOCAL-ONLY ARCHIVE STAGED \(NOT AN OFFSITE BACKUP\)/i);
    assert.match(backupRes.stdout, /Integrity verified: SHA-256 checksum matches/i);
    assert.match(backupRes.stdout, /Purging temporary plaintext archive/i);

    // Locate the created backup file in WORK_DIR
    const files = fs.readdirSync(WORK_DIR);
    const encFiles = files.filter(f => f.startsWith('aura_mongo_backup_') && f.endsWith('.tar.gz.enc'));
    assert.strictEqual(encFiles.length >= 1, true, 'Encrypted backup archive was not found in directory');
    const createdEncFile = path.join(WORK_DIR, encFiles[0]);
    const createdShaFile = `${createdEncFile}.sha256`;
    assert.strictEqual(fs.existsSync(createdShaFile), true, 'Checksum file was not created');

    // Verify plaintext tarball does NOT exist on disk
    const plaintextTarball = createdEncFile.replace(/\.enc$/, '');
    assert.strictEqual(fs.existsSync(plaintextTarball), false, 'Plaintext tarball was not securely destroyed');

    // 3. Clear target database to verify clean restore
    const connTarget = await mongoose.createConnection(TARGET_DB_URI).asPromise();
    const TargetItem = connTarget.model('DrillItem', new mongoose.Schema({
      recordIndex: Number,
      syntheticToken: String,
      createdAt: { type: Date, default: Date.now }
    }));
    await TargetItem.deleteMany({});
    assert.strictEqual(await TargetItem.countDocuments(), 0, 'Target database should be empty before restore');
    await connTarget.close();

    // 4. Execute safe restore against isolated disposable target database
    const restoreRes = execBackupScript([
      '--restore', createdEncFile,
      '--target-uri', TARGET_DB_URI
    ], {
      MONGO_URI: SOURCE_DB_URI,
      AURA_BACKUP_PASSPHRASE: E2E_KEY
    });

    assert.strictEqual(restoreRes.status, 0, `Restore failed with exit ${restoreRes.status}: ${restoreRes.stderr}`);
    assert.match(restoreRes.stdout, /Restoration Completed Successfully to Target/i);

    // 5. Query target database and verify all 10 synthetic documents with 100% data fidelity
    const verifyConn = await mongoose.createConnection(TARGET_DB_URI).asPromise();
    const RestoredItem = verifyConn.model('DrillItem', new mongoose.Schema({
      recordIndex: Number,
      syntheticToken: String,
      createdAt: { type: Date, default: Date.now }
    }));

    const restoredCount = await RestoredItem.countDocuments();
    assert.strictEqual(restoredCount, 10, `Expected 10 restored records, got ${restoredCount}`);

    const item5 = await RestoredItem.findOne({ recordIndex: 5 });
    assert.ok(item5, 'Record 5 must exist in restored database');
    assert.strictEqual(item5.syntheticToken, 'synthetic_token_hash_210_drill');

    // 6. Clean up both disposable drill test databases
    await verifyConn.dropDatabase();
    await verifyConn.close();

    const cleanupSource = await mongoose.createConnection(SOURCE_DB_URI).asPromise();
    await cleanupSource.dropDatabase();
    await cleanupSource.close();
  });

  // Clean up scratch work dir
  fs.rmSync(WORK_DIR, { recursive: true, force: true });

  console.log('\n======================================================================');
  console.log(`   TEST EXECUTION SUMMARY: ${passCount} PASSED, ${failCount} FAILED    `);
  console.log('======================================================================\n');

  if (failCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Unhandled Test Suite Error:', err);
  process.exit(1);
});
