const { Readable } = require('stream');
const cloudinary = require('cloudinary').v2;
const ImageKit = require('imagekit');

// Check if ImageKit is configured
const isImageKitConfigured = !!(
  process.env.IMAGEKIT_PUBLIC_KEY &&
  process.env.IMAGEKIT_PRIVATE_KEY &&
  process.env.IMAGEKIT_URL_ENDPOINT
);

let imagekit = null;
if (isImageKitConfigured) {
  imagekit = new ImageKit({
    publicKey: process.env.IMAGEKIT_PUBLIC_KEY,
    privateKey: process.env.IMAGEKIT_PRIVATE_KEY,
    urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT,
  });
  console.log('[Storage] ImageKit storage initialized as primary upload provider.');
}

// Keep Cloudinary config as fallback or for legacy asset deletions
if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}

/**
 * Upload a buffer to ImageKit (Primary) with Cloudinary fallback.
 * Returns normalized object matching Cloudinary shape so calling routes need zero changes.
 *
 * @param {Buffer} buffer - File buffer from multer memoryStorage
 * @param {object} options - Upload options (folder, resource_type, format, etc.)
 * @returns {Promise<object>} Upload result
 */
const uploadToCloudinary = (buffer, options = {}) => {
  if (isImageKitConfigured && imagekit) {
    return new Promise((resolve, reject) => {
      const ext = options.format || (options.resource_type === 'video' ? 'mp4' : (options.resource_type === 'raw' ? 'm4a' : 'jpg'));
      const uniqueSuffix = Date.now() + '_' + Math.random().toString(36).substring(2, 8);
      const fileName = `media_${uniqueSuffix}.${ext}`;
      let folder = options.folder || '/aura-app/media';
      if (!folder.startsWith('/')) folder = `/${folder}`;

      imagekit.upload(
        {
          file: buffer,
          fileName: fileName,
          folder: folder,
          useUniqueFileName: true,
        },
        (error, result) => {
          if (error) {
            console.error('[Storage] ImageKit upload error:', error.message || error);
            return reject(error);
          }

          // Normalize response to match Cloudinary shape
          resolve({
            secure_url: result.url,
            url: result.url,
            public_id: result.fileId,
            resource_type: result.fileType === 'image' ? 'image' : (result.fileType === 'video' ? 'video' : 'raw'),
            format: result.format || ext,
            width: result.width || null,
            height: result.height || null,
            duration: result.duration || null,
            bytes: result.size,
            fileId: result.fileId,
            filePath: result.filePath,
          });
        }
      );
    });
  }

  // Fallback to Cloudinary if ImageKit is not configured
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder || 'aura-app',
        resource_type: options.resource_type || 'auto',
        transformation: options.transformation || [],
        ...options,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );
    const readable = new Readable();
    readable.push(buffer);
    readable.push(null);
    readable.pipe(uploadStream);
  });
};

/**
 * Delete a file by publicId or fileId.
 * Supports both ImageKit (fileId or filePath) and Cloudinary public_ids.
 *
 * @param {string} publicId - ImageKit fileId / filePath or Cloudinary public_id
 * @param {string} resourceType - 'image' | 'video' | 'raw'
 */
const deleteFromCloudinary = async (publicId, resourceType = 'image') => {
  if (!publicId) return;

  // Try ImageKit deletion first if ImageKit is configured
  if (isImageKitConfigured && imagekit) {
    try {
      // 1. Direct fileId deletion
      const ikResult = await new Promise((resolve, reject) => {
        imagekit.deleteFile(publicId, (err, res) => {
          if (err) return reject(err);
          resolve(res);
        });
      });
      return ikResult;
    } catch (_) {
      // 2. If publicId is a path (e.g. aura-app/profile-photos/file.jpg)
      if (typeof publicId === 'string' && publicId.includes('/')) {
        try {
          const parts = publicId.split('/');
          const fileName = parts.pop();
          const folder = '/' + parts.join('/');
          const files = await new Promise((resolve, reject) => {
            imagekit.listFiles({ path: folder, name: fileName }, (err, res) => {
              if (err) return reject(err);
              resolve(res);
            });
          });
          if (files && files.length > 0 && files[0].fileId) {
            await new Promise((resolve, reject) => {
              imagekit.deleteFile(files[0].fileId, (err, res) => {
                if (err) return reject(err);
                resolve(res);
              });
            });
            return { result: 'ok' };
          }
        } catch (findErr) {
          // ignore and fallback
        }
      }
    }
  }

  // Legacy Cloudinary fallback
  try {
    if (cloudinary && process.env.CLOUDINARY_CLOUD_NAME) {
      const result = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
      return result;
    }
  } catch (err) {
    console.error('[Storage] Delete error:', err.message);
  }
};

module.exports = {
  cloudinary,
  imagekit,
  uploadToCloudinary,
  deleteFromCloudinary,
  // Alias for clearer naming
  uploadToStorage: uploadToCloudinary,
  deleteFromStorage: deleteFromCloudinary,
};
