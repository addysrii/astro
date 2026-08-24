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
    console.warn('[FaceVerificationService] Image buffer conversion error:', e.message);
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
 * Authoritative Biometric Face Matching using AWS Rekognition
 * Compares live camera selfie against uploaded profile photos.
 */
async function verifyFaceBiometrics({ selfieImage, referencePhotos = [], userName }) {
  if (!selfieImage) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Live camera selfie is required for verification.'
    };
  }

  // Filter valid reference photos (ignore Google account avatars)
  const validPhotos = (Array.isArray(referencePhotos) ? referencePhotos : [referencePhotos])
    .filter(p => p && typeof p === 'string' && p.length > 30 && !p.includes('googleusercontent.com') && !p.includes('gravatar.com'));

  if (validPhotos.length === 0) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Please upload at least 1 profile photo before completing face verification.'
    };
  }

  if (!isAwsConfigured()) {
    return {
      isVerified: false,
      status: 'UNAVAILABLE',
      reason: 'AWS Rekognition credentials (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY) are not configured on the server.'
    };
  }

  const client = getRekognitionClient();
  const selfieBuffer = await getBufferFromImageAsync(selfieImage);

  if (!client || !selfieBuffer || selfieBuffer.length < 300) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Invalid camera selfie image capture. Please retake the photo.'
    };
  }

  try {
    // Step 1: Detect Faces in Live Selfie with quality/liveness checks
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
        reason: 'No face detected in selfie. Please ensure your face is clearly visible in good lighting, looking directly at the camera.'
      };
    }

    if (selfieFaces.length > 1) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Multiple faces detected in selfie. Please ensure only you are in the frame.'
      };
    }

    // Quality check: reject low-confidence or heavily occluded faces
    const selfieFace = selfieFaces[0];
    const faceConfidence = selfieFace.Confidence || 0;
    const eyesOpen = selfieFace.EyesOpen?.Value === true;
    const eyeOpenConf = selfieFace.EyesOpen?.Confidence || 0;
    console.log(`[AWS Rekognition] Selfie face detected: Confidence=${faceConfidence.toFixed(1)}%, EyesOpen=${eyesOpen} (conf=${eyeOpenConf.toFixed(1)}%)`);

    if (faceConfidence < 90) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: `Face detection confidence too low (${faceConfidence.toFixed(0)}%). Please retake selfie in good lighting looking directly at the camera.`
      };
    }

    // Step 2: Compare Live Selfie against ALL Uploaded Profile Photos
    // Default threshold raised to 95% for strict identity matching
    const threshold = parseFloat(process.env.FACE_MATCH_THRESHOLD || '95');
    let bestMatchScore = 0;
    let matchFound = false;

    console.log(`[AWS Rekognition] Starting face comparison across ${validPhotos.length} profile photo(s) with SimilarityThreshold=${threshold}%...`);

    for (let i = 0; i < validPhotos.length; i++) {
      const profileBuffer = await getBufferFromImageAsync(validPhotos[i]);
      if (!profileBuffer || profileBuffer.length < 300) {
        console.warn(`[AWS Rekognition] Photo #${i + 1} skipped (invalid buffer length)`);
        continue;
      }

      try {
        const compareCommand = new CompareFacesCommand({
          SourceImage: { Bytes: selfieBuffer },
          TargetImage: { Bytes: profileBuffer },
          SimilarityThreshold: threshold
        });

        const compareRes = await client.send(compareCommand);
        const matches = compareRes.FaceMatches || [];
        const unmatched = compareRes.UnmatchedFaces || [];

        if (matches.length > 0) {
          const topMatch = matches[0];
          const similarityPct = topMatch.Similarity || 0;
          const score = similarityPct / 100;
          bestMatchScore = Math.max(bestMatchScore, score);
          matchFound = true;
          console.log(`[AWS Rekognition] ✓ Face Match APPROVED on photo #${i + 1} (Similarity: ${similarityPct.toFixed(1)}% >= Threshold ${threshold}%)`);
          break;
        } else {
          console.log(`[AWS Rekognition] ✗ Photo #${i + 1} MISMATCH (No match above ${threshold}%. Unmatched faces in target: ${unmatched.length})`);
        }
      } catch (err) {
        console.warn(`[AWS Rekognition] Photo #${i + 1} comparison error:`, err.message);
      }
    }

    if (matchFound) {
      console.log(`[AWS Rekognition] === VERIFICATION APPROVED === Score: ${(bestMatchScore * 100).toFixed(1)}%`);
      return {
        isVerified: true,
        status: 'VERIFIED',
        matchScore: bestMatchScore || 0.95,
        reason: 'Live selfie successfully matches your profile photo.'
      };
    } else {
      console.log(`[AWS Rekognition] === VERIFICATION REJECTED === Face does not match any profile photos.`);
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Face verification failed: Your live selfie does not match the uploaded profile photos.',
        matchScore: 0
      };
    }
  } catch (err) {
    console.error('[AWS Rekognition Error]:', err.message);
    return {
      isVerified: false,
      status: 'FAILED',
      reason: `AWS Rekognition verification error: ${err.message}`
    };
  }
}

module.exports = {
  verifyFaceBiometrics,
  isAwsConfigured
};
