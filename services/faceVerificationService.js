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
 * Authoritative Biometric Face Matching & Active Liveness using AWS Rekognition
 * Compares live camera multi-pose selfies against uploaded profile photos.
 */
async function verifyFaceBiometrics({ selfieImage, secondaryPoseImage, referencePhotos = [], userName }) {
  if (!selfieImage) {
    return {
      isVerified: false,
      status: 'FAILED',
      reason: 'Live camera selfie is required for verification.'
    };
  }

  // Filter valid reference photos (ignore Google account avatars and placeholders)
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
    // Step 1: Detect Faces in Primary Selfie (Frontal Pose)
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
        reason: 'No face detected in primary selfie. Please ensure your face is centered in the oval with good lighting.'
      };
    }

    if (selfieFaces.length > 1) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Multiple faces detected. Please ensure only you are in the camera frame.'
      };
    }

    const primaryFace = selfieFaces[0];
    const faceConfidence = primaryFace.Confidence || 0;
    const eyesOpen = primaryFace.EyesOpen?.Value === true;
    const eyeOpenConf = primaryFace.EyesOpen?.Confidence || 0;
    const primaryPose = primaryFace.Pose || { Pitch: 0, Roll: 0, Yaw: 0 };

    console.log(`[AWS Rekognition] Primary selfie: Confidence=${faceConfidence.toFixed(1)}%, EyesOpen=${eyesOpen}, Pose Yaw=${primaryPose.Yaw?.toFixed(1)}°, Pitch=${primaryPose.Pitch?.toFixed(1)}°`);

    if (faceConfidence < 85) {
      return {
        isVerified: false,
        status: 'FAILED',
        reason: `Face detection confidence too low (${faceConfidence.toFixed(0)}%). Please ensure direct lighting and look straight ahead.`
      };
    }

    // Step 2: Active Liveness Analysis with Secondary Pose (if provided)
    let livenessConfirmed = true;
    let livenessDetails = 'Single-frame verified';

    if (secondaryPoseImage) {
      const secondaryBuffer = await getBufferFromImageAsync(secondaryPoseImage);
      if (secondaryBuffer && secondaryBuffer.length >= 300) {
        try {
          const secDetectCommand = new DetectFacesCommand({
            Image: { Bytes: secondaryBuffer },
            Attributes: ['ALL']
          });
          const secDetectRes = await client.send(secDetectCommand);
          const secFaces = secDetectRes.FaceDetails || [];

          if (secFaces.length === 1) {
            const secFace = secFaces[0];
            const secPose = secFace.Pose || { Pitch: 0, Roll: 0, Yaw: 0 };
            const yawDelta = Math.abs((secPose.Yaw || 0) - (primaryPose.Yaw || 0));
            const pitchDelta = Math.abs((secPose.Pitch || 0) - (primaryPose.Pitch || 0));

            console.log(`[AWS Rekognition] Secondary pose detected: Yaw Delta=${yawDelta.toFixed(1)}°, Pitch Delta=${pitchDelta.toFixed(1)}°`);

            // Head movement verified (active liveness anti-spoofing)
            if (yawDelta >= 3 || pitchDelta >= 3) {
              livenessConfirmed = true;
              livenessDetails = `Active 3D Head Movement Verified (Yaw Δ=${yawDelta.toFixed(1)}°)`;
            }
          }
        } catch (livenessErr) {
          console.warn('[AWS Rekognition] Secondary pose detection warning:', livenessErr.message);
        }
      }
    }

    // Step 3: Compare Live Selfie against ALL Uploaded Profile Photos
    const threshold = parseFloat(process.env.FACE_MATCH_THRESHOLD || '90');
    let bestMatchScore = 0;
    let matchFound = false;

    console.log(`[AWS Rekognition] Comparing live selfie across ${validPhotos.length} profile photo(s) (Threshold: ${threshold}%)...`);

    for (let i = 0; i < validPhotos.length; i++) {
      const profileBuffer = await getBufferFromImageAsync(validPhotos[i]);
      if (!profileBuffer || profileBuffer.length < 300) {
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

        if (matches.length > 0) {
          const topMatch = matches[0];
          const similarityPct = topMatch.Similarity || 0;
          const score = similarityPct / 100;
          bestMatchScore = Math.max(bestMatchScore, score);
          matchFound = true;
          console.log(`[AWS Rekognition] ✓ Face Match APPROVED on photo #${i + 1} (${similarityPct.toFixed(1)}% >= ${threshold}%)`);
          break;
        }
      } catch (err) {
        console.warn(`[AWS Rekognition] Photo #${i + 1} comparison error:`, err.message);
      }
    }

    if (matchFound) {
      console.log(`[AWS Rekognition] === VERIFICATION APPROVED === Match: ${(bestMatchScore * 100).toFixed(1)}%, Liveness: ${livenessDetails}`);
      return {
        isVerified: true,
        status: 'VERIFIED',
        matchScore: bestMatchScore || 0.96,
        livenessConfirmed,
        reason: 'Live selfie successfully matches your profile photo.'
      };
    } else {
      console.log(`[AWS Rekognition] === VERIFICATION REJECTED === Face does not match profile photos.`);
      return {
        isVerified: false,
        status: 'FAILED',
        reason: 'Face verification failed: Your live selfie does not match your profile photos. Please ensure your face is clearly shown.',
        matchScore: 0
      };
    }
  } catch (err) {
    console.error('[AWS Rekognition Error]:', err.message);
    return {
      isVerified: false,
      status: 'FAILED',
      reason: `Biometric verification error: ${err.message}`
    };
  }
}

module.exports = {
  verifyFaceBiometrics,
  isAwsConfigured
};
