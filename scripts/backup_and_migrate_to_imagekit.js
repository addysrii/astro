const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const mongoose = require('mongoose');
const ImageKit = require('imagekit');

// Initialize ImageKit
const imagekit = new ImageKit({
  publicKey: process.env.IMAGEKIT_PUBLIC_KEY,
  privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
  urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT
});

// Helper: Download a remote file to buffer and to disk
function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    const req = protocol.get(url, (res) => {
      // Handle redirects
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return downloadFile(res.headers.location, destPath).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        return reject(new Error(`Failed to download ${url}: status code ${res.statusCode}`));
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
    req.setTimeout(15000, () => {
      req.destroy();
      reject(new Error(`Download timeout for ${url}`));
    });
  });
}

// Helper: Upload a buffer to ImageKit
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

async function run() {
  console.log('====================================================');
  console.log(' Starting Complete Media Backup & ImageKit Migration');
  console.log('====================================================');

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(__dirname, `../backups/media_backup_${timestamp}`);
  const photosDir = path.join(backupDir, 'profile-photos');
  const messagesDir = path.join(backupDir, 'messages');

  fs.mkdirSync(photosDir, { recursive: true });
  fs.mkdirSync(messagesDir, { recursive: true });

  console.log(`\n📁 Backup directory created: ${backupDir}`);

  // Connect to DB
  await mongoose.connect(process.env.MONGO_URI);
  console.log(' Connected to MongoDB');

  const usersCollection = mongoose.connection.db.collection('users');
  const messagesCollection = mongoose.connection.db.collection('messages');

  // 1. Fetch all users with photos
  const usersWithPhotos = await usersCollection.find({ 'photos.0': { $exists: true } }).toArray();
  console.log(` Found ${usersWithPhotos.length} users with photos.`);

  // Save raw MongoDB snapshot
  fs.writeFileSync(
    path.join(backupDir, 'users_db_backup.json'),
    JSON.stringify(usersWithPhotos, null, 2)
  );

  // 2. Fetch all messages with cloudinary media
  const messagesWithMedia = await messagesCollection.find({
    $or: [
      { text: { $regex: 'cloudinary' } },
      { mediaUrl: { $regex: 'cloudinary' } }
    ]
  }).toArray();
  console.log(` Found ${messagesWithMedia.length} messages with Cloudinary media.`);

  fs.writeFileSync(
    path.join(backupDir, 'messages_db_backup.json'),
    JSON.stringify(messagesWithMedia, null, 2)
  );

  const urlMap = {}; // oldUrl -> newUrl
  let totalPhotosDownloaded = 0;
  let totalPhotosUploaded = 0;
  let totalPhotosFailed = 0;

  // STEP A: Download & Backup all photos locally, then upload to ImageKit
  console.log('\n--- Step 1: Backing up and Migrating User Profile Photos ---');

  for (let i = 0; i < usersWithPhotos.length; i++) {
    const user = usersWithPhotos[i];
    const userName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user._id.toString();
    console.log(`\n[${i + 1}/${usersWithPhotos.length}] Processing user: ${userName} (${user.photos.length} photos)`);

    const updatedPhotos = [];

    for (let p = 0; p < user.photos.length; p++) {
      const originalUrl = user.photos[p];
      if (!originalUrl || typeof originalUrl !== 'string') {
        updatedPhotos.push(originalUrl);
        continue;
      }

      // Check if already mapped
      if (urlMap[originalUrl]) {
        console.log(`  Photo #${p + 1}: Reusing already migrated URL`);
        updatedPhotos.push(urlMap[originalUrl]);
        continue;
      }

      // If not a cloudinary url, keep it
      if (!originalUrl.includes('cloudinary.com')) {
        console.log(`  Photo #${p + 1}: Skipping non-cloudinary URL (${originalUrl.substring(0, 30)}...)`);
        updatedPhotos.push(originalUrl);
        continue;
      }

      // Extract filename
      const urlParts = originalUrl.split('/');
      let rawFileName = urlParts[urlParts.length - 1] || `photo_${p}.jpg`;
      // Clean query params if any
      rawFileName = rawFileName.split('?')[0];
      const localFileName = `${user._id}_${p}_${rawFileName}`;
      const localFilePath = path.join(photosDir, localFileName);

      try {
        // Download and save to disk
        process.stdout.write(`  Photo #${p + 1}: Downloading... `);
        const buffer = await downloadFile(originalUrl, localFilePath);
        totalPhotosDownloaded++;
        process.stdout.write(`Saved (${(buffer.length / 1024).toFixed(1)} KB) -> Uploading to ImageKit... `);

        // Upload to ImageKit
        const uploadResult = await uploadToImageKit(buffer, localFileName, '/aura-app/profile-photos');
        totalPhotosUploaded++;
        console.log(`Done! New URL: ${uploadResult.url}`);

        urlMap[originalUrl] = uploadResult.url;
        updatedPhotos.push(uploadResult.url);
      } catch (err) {
        totalPhotosFailed++;
        console.log(`FAILED: ${err.message}`);
        // Keep original URL on failure so data is not lost
        updatedPhotos.push(originalUrl);
      }
    }

    // Update user in DB
    await usersCollection.updateOne(
      { _id: user._id },
      { $set: { photos: updatedPhotos } }
    );
  }

  // STEP B: Messages media migration
  console.log('\n--- Step 2: Backing up and Migrating Messages Media ---');
  for (let m = 0; m < messagesWithMedia.length; m++) {
    const msg = messagesWithMedia[m];
    const targetUrl = msg.mediaUrl || msg.text;
    if (!targetUrl || !targetUrl.includes('cloudinary.com')) continue;

    if (urlMap[targetUrl]) {
      const newUrl = urlMap[targetUrl];
      const updateDoc = {};
      if (msg.mediaUrl === targetUrl) updateDoc.mediaUrl = newUrl;
      if (msg.text === targetUrl) updateDoc.text = newUrl;
      await messagesCollection.updateOne({ _id: msg._id }, { $set: updateDoc });
      continue;
    }

    const urlParts = targetUrl.split('/');
    let rawFileName = urlParts[urlParts.length - 1] || `msg_media_${m}.jpg`;
    rawFileName = rawFileName.split('?')[0];
    const localFileName = `msg_${msg._id}_${rawFileName}`;
    const localFilePath = path.join(messagesDir, localFileName);

    try {
      process.stdout.write(`  Msg #${m + 1}: Downloading... `);
      const buffer = await downloadFile(targetUrl, localFilePath);
      process.stdout.write(`Saved -> Uploading to ImageKit... `);
      const isVoice = targetUrl.includes('voice-notes') || targetUrl.endsWith('.m4a') || targetUrl.endsWith('.mp3');
      const folder = isVoice ? '/aura-app/voice-notes' : '/aura-app/chat';
      const uploadResult = await uploadToImageKit(buffer, localFileName, folder);
      console.log(`Done!`);

      urlMap[targetUrl] = uploadResult.url;
      const updateDoc = {};
      if (msg.mediaUrl === targetUrl) updateDoc.mediaUrl = uploadResult.url;
      if (msg.text === targetUrl) updateDoc.text = uploadResult.url;
      await messagesCollection.updateOne({ _id: msg._id }, { $set: updateDoc });
    } catch (err) {
      console.log(`FAILED: ${err.message}`);
    }
  }

  // Save URL map
  fs.writeFileSync(
    path.join(backupDir, 'url_migration_map.json'),
    JSON.stringify(urlMap, null, 2)
  );

  console.log('\n====================================================');
  console.log(' 🎉 BACKUP & MIGRATION SUMMARY:');
  console.log(` - Local Backup Directory: ${backupDir}`);
  console.log(` - Total Photos Downloaded & Saved to Disk: ${totalPhotosDownloaded}`);
  console.log(` - Total Photos Uploaded to ImageKit: ${totalPhotosUploaded}`);
  console.log(` - Failed: ${totalPhotosFailed}`);
  console.log(` - URL Mappings recorded: ${Object.keys(urlMap).length}`);
  console.log('====================================================\n');

  process.exit(0);
}

run().catch((err) => {
  console.error('Fatal error during migration:', err);
  process.exit(1);
});
