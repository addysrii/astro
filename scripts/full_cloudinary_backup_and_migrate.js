const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const cloudinary = require('cloudinary').v2;
const ImageKit = require('imagekit');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true
});

const imagekit = new ImageKit({
  publicKey: process.env.IMAGEKIT_PUBLIC_KEY,
  privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
  urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT
});

const BACKUP_ROOT = path.join(__dirname, '../backups/cloudinary_complete_backup');
const MANIFEST_PATH = path.join(BACKUP_ROOT, 'manifest.json');

// Helper: Download a file
function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    const req = protocol.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadFile(res.headers.location, destPath).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        fs.writeFileSync(destPath, buffer);
        resolve(buffer);
      });
    });
    req.on('error', reject);
    req.setTimeout(25000, () => {
      req.destroy();
      reject(new Error(`Timeout downloading ${url}`));
    });
  });
}

// Helper: Upload to ImageKit
function uploadToImageKit(buffer, fileName, folder) {
  return new Promise((resolve, reject) => {
    imagekit.upload(
      {
        file: buffer,
        fileName: fileName,
        folder: folder,
        useUniqueFileName: false
      },
      (err, result) => {
        if (err) return reject(err);
        resolve(result);
      }
    );
  });
}

// Helper: Fetch all resources from Cloudinary
async function fetchAllCloudinaryResources(resourceType) {
  const all = [];
  let next_cursor = null;
  do {
    const res = await cloudinary.api.resources({
      resource_type: resourceType,
      type: 'upload',
      max_results: 500,
      next_cursor: next_cursor
    });
    all.push(...res.resources);
    next_cursor = res.next_cursor;
    console.log(` Fetched ${all.length} ${resourceType} resources so far...`);
  } while (next_cursor);
  return all;
}

// Simple worker pool
async function asyncPool(limit, items, iteratorFn) {
  const ret = [];
  const executing = new Set();
  for (const item of items) {
    const p = Promise.resolve().then(() => iteratorFn(item));
    ret.push(p);
    executing.add(p);
    const clean = () => executing.delete(p);
    p.then(clean).catch(clean);
    if (executing.size >= limit) {
      await Promise.race(executing);
    }
  }
  return Promise.all(ret);
}

async function run() {
  console.log('===========================================================');
  console.log(' Starting FULL Cloudinary Asset Archival & ImageKit Sync');
  console.log('===========================================================');

  fs.mkdirSync(BACKUP_ROOT, { recursive: true });

  // Load existing manifest if any
  let manifest = {};
  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    } catch (_) {}
  }

  // 1. Fetch all images & videos
  console.log('\n[1/3] Scanning Cloudinary Admin API for all stored assets...');
  const images = await fetchAllCloudinaryResources('image');
  const videos = await fetchAllCloudinaryResources('video');
  const totalAssets = [...images, ...videos];
  console.log(`\nFound total of ${totalAssets.length} assets (${images.length} images, ${videos.length} videos) in Cloudinary.\n`);

  let downloadedCount = 0;
  let uploadedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  console.log('[2/3] Downloading locally and syncing to ImageKit in parallel (Concurrency: 5)...');

  let processed = 0;

  await asyncPool(5, totalAssets, async (asset) => {
    processed++;
    const publicId = asset.public_id;
    const secureUrl = asset.secure_url;
    const format = asset.format || 'jpg';
    
    // Determine folder & local destination
    const parts = publicId.split('/');
    const rawFileName = `${parts.pop()}.${format}`;
    const subFolder = parts.join('/') || 'root';
    const localDir = path.join(BACKUP_ROOT, subFolder);
    const localPath = path.join(localDir, rawFileName);
    const ikFolder = `/${subFolder}`;

    // Check if already in manifest
    if (manifest[publicId] && manifest[publicId].ikUrl && fs.existsSync(localPath)) {
      skippedCount++;
      return;
    }

    fs.mkdirSync(localDir, { recursive: true });

    try {
      // 1. Read existing file or download
      let buffer;
      if (fs.existsSync(localPath)) {
        buffer = fs.readFileSync(localPath);
      } else {
        buffer = await downloadFile(secureUrl, localPath);
        downloadedCount++;
      }

      // 2. Upload to ImageKit if not yet uploaded
      let ikUrl = manifest[publicId]?.ikUrl;
      if (!ikUrl) {
        const ikRes = await uploadToImageKit(buffer, rawFileName, ikFolder);
        ikUrl = ikRes.url;
        uploadedCount++;
      }

      manifest[publicId] = {
        publicId,
        cloudinaryUrl: secureUrl,
        ikUrl,
        format,
        bytes: asset.bytes || buffer.length,
        localPath
      };

      if (processed % 25 === 0 || processed === totalAssets.length) {
        console.log(` Progress: ${processed}/${totalAssets.length} (${((processed / totalAssets.length) * 100).toFixed(1)}%) | Downloaded: ${downloadedCount} | Uploaded: ${uploadedCount} | Skipped: ${skippedCount}`);
        // Periodic manifest save
        fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
      }
    } catch (err) {
      failedCount++;
      console.error(` Error processing ${publicId}: ${err.message}`);
    }
  });

  // Final manifest save
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));

  console.log('\n===========================================================');
  console.log(' COMPLETE ARCHIVAL & SYNC SUMMARY:');
  console.log(` - Local Archival Folder: ${BACKUP_ROOT}`);
  console.log(` - Total Assets Processed: ${processed}`);
  console.log(` - Newly Downloaded to Disk: ${downloadedCount}`);
  console.log(` - Newly Uploaded to ImageKit: ${uploadedCount}`);
  console.log(` - Already Synced / Skipped: ${skippedCount}`);
  console.log(` - Failed: ${failedCount}`);
  console.log(` - Total Entries in Manifest: ${Object.keys(manifest).length}`);
  console.log('===========================================================\n');

  process.exit(0);
}

run().catch((err) => {
  console.error('Fatal archival error:', err);
  process.exit(1);
});
