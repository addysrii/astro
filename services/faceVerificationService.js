const { RekognitionClient, CompareFacesCommand, DetectFacesCommand } = require('@aws-sdk/client-rekognition');

/**
 * Helper to convert base64 or URL image string into Buffer
 */
async function getBufferFromImageAsync(imgStr) {
  if (!imgStr || typeof imgStr !== 'string') return null;
  try {
    if (imgStr.startsWith('data:image')) {
      const rawBase64 = imgStr.replace(/^data:image\/\w+;base64,/, '');
      return Buffer.from(rawBase64, 'base64');
    } else if (imgStr.startsWith('http://') || imgStr.startsWith('https://')) {
      const resp = await fetch(imgStr);
      if (resp.ok) {
        const arrayBuf = await resp.arrayBuffer();
        return Buffer.from(arrayBuf);
      }
    } else if (imgStr.length > 300) {
      return Buffer.from(imgStr.replace(/^data:[^;]+;base64,/, ''), 'base64');
    }
  } catch (e) {
    console.warn('[FaceVerificationService] Image buffer fetch error:', e.message);
  }
  return null;
}

/**
 * Check if AWS Rekognition environment variables are configured
 */
function isAwsConfigured() {
  return !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

/**
 * Get configured AWS Rekognition Client instance
 */
function getRekognitionClient() {
  if (!isAwsConfigured()) return null;
  return new RekognitionClient({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    }
  });
}

/**
 * Perform AWS Rekognition Face Matching across Minimum 3 User-Uploaded Profile Photos
 */
async function verifyFaceBiometrics({ selfieImage, referencePhotos = [], userName }) {
  // Fail Closed if AWS Rekognition credentials are not configured
  if (!isAwsConfigured()) {
    return {
      isVerified: false,
      status: 'UNAVAILABLE',
      reason: 'Face verification service is not configured. AWS Rekognition credentials missing.'
    };
  }

  if (!selfieImage) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Live selfie camera image is required.'
    };
  }

  const selfieBuffer = await getBufferFromImageAsync(selfieImage);
  if (!selfieBuffer || selfieBuffer.length < 300) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Invalid camera selfie image capture.'
    };
  }

  // Filter valid reference photos (ignore Google account avatars)
  const validPhotos = (Array.isArray(referencePhotos) ? referencePhotos : [referencePhotos])
    .filter(p => p && typeof p === 'string' && p.length > 30 && !p.includes('googleusercontent.com') && !p.includes('gravatar.com'));

  if (validPhotos.length < 3) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: `Minimum 3 uploaded profile photos required before face verification. You have ${validPhotos.length}/3 photos.`
    };
  }

  const client = getRekognitionClient();
  if (!client) {
    return {
      isVerified: false,
      status: 'UNAVAILABLE',
      reason: 'Face verification service is not configured.'
    };
  }

  try {
    // 1. Step 1: Detect Faces in Live Selfie
    const selfieDetectCommand = new DetectFacesCommand({
      Image: { Bytes: selfieBuffer },
      Attributes: ['ALL']
    });
    const selfieDetectRes = await client.send(selfieDetectCommand);
    const selfieFaces = selfieDetectRes.FaceDetails || [];

    if (selfieFaces.length === 0) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'No face detected in live selfie camera scan.'
      };
    }

    if (selfieFaces.length > 1) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Multiple faces detected in camera scan. Please ensure only your face is visible.'
      };
    }

    // 2. Step 2: Compare Live Selfie against ALL 3+ Uploaded Profile Photos
    const threshold = parseFloat(process.env.FACE_MATCH_THRESHOLD || '70');
    let bestMatchScore = 0;
    let matchFound = false;

    for (let i = 0; i < validPhotos.length; i++) {
      const photoUrl = validPhotos[i];
      const profileBuffer = await getBufferFromImageAsync(photoUrl);
      if (!profileBuffer || profileBuffer.length < 300) continue;

      try {
        const compareCommand = new CompareFacesCommand({
          SourceImage: { Bytes: selfieBuffer },
          TargetImage: { Bytes: profileBuffer },
          SimilarityThreshold: threshold
        });

        const compareRes = await client.send(compareCommand);
        const matches = compareRes.FaceMatches || [];

        if (matches.length > 0) {
          const topMatch = matches[0];
          const score = topMatch.Similarity ? topMatch.Similarity / 100 : 0.95;
          bestMatchScore = Math.max(bestMatchScore, score);
          matchFound = true;
          console.log(`[AWS Rekognition] Face match APPROVED against profile photo #${i + 1} (${(score * 100).toFixed(1)}% similarity)`);
          break; // Verified successfully!
        }
      } catch (err) {
        console.warn(`[AWS Rekognition] Comparison error on photo #${i + 1}:`, err.message);
      }
    }

    if (matchFound) {
      return {
        isVerified: true,
        status: 'VERIFIED',
        matchScore: bestMatchScore || 0.95
      };
    } else {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Face does not match any of your uploaded profile photos.',
        matchScore: 0
      };
    }
  } catch (err) {
    console.error('[AWS Rekognition Service Error]:', err.message);
    return {
      isVerified: false,
      status: 'FAILED',
      reason: `Face verification error: ${err.message}`
    };
  }
}

module.exports = {
  verifyFaceBiometrics,
  isAwsConfigured
};
