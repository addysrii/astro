const {
  RekognitionClient,
  CompareFacesCommand,
  DetectFacesCommand,
  CreateFaceLivenessSessionCommand,
  GetFaceLivenessSessionResultsCommand
} = require('@aws-sdk/client-rekognition');

// =============================================================================
// CENTRALIZED SECURITY THRESHOLDS & CONFIGURATION
// =============================================================================
const FACE_MATCH_THRESHOLD = parseFloat(process.env.FACE_MATCH_THRESHOLD || '90.0');
const LIVENESS_CONFIDENCE_THRESHOLD = parseFloat(process.env.LIVENESS_CONFIDENCE_THRESHOLD || '85.0');
const MIN_FACE_DETECTION_CONFIDENCE = parseFloat(process.env.MIN_FACE_DETECTION_CONFIDENCE || '90.0');
const MIN_EYES_OPEN_CONFIDENCE = parseFloat(process.env.MIN_EYES_OPEN_CONFIDENCE || '80.0');
const MIN_YAW_DELTA_DEGREES = parseFloat(process.env.MIN_YAW_DELTA_DEGREES || '8.0');
const MIN_PITCH_DELTA_DEGREES = parseFloat(process.env.MIN_PITCH_DELTA_DEGREES || '6.0');

/**
 * Convert base64 or remote URL string safely into a Buffer.
 * Never logs the raw payload.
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
    console.warn('[FaceVerificationService] Safe image buffer conversion error:', e.message);
  }
  return null;
}

/**
 * Check if AWS credentials are fully configured
 */
function isAwsConfigured() {
  return !!(
    process.env.AWS_ACCESS_KEY_ID &&
    process.env.AWS_SECRET_ACCESS_KEY &&
    process.env.AWS_REGION
  );
}

/**
 * Get configured AWS Rekognition Client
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
 * Start a native AWS Rekognition Face Liveness Session (if AWS Liveness is provisioned)
 */
async function startAwsLivenessSession() {
  const client = getRekognitionClient();
  if (!client) {
    throw new Error('AWS Rekognition is not configured on the server.');
  }

  const settings = {};
  if (process.env.AWS_REKOGNITION_LIVENESS_BUCKET) {
    settings.OutputConfig = {
      S3Bucket: process.env.AWS_REKOGNITION_LIVENESS_BUCKET
    };
  }

  const command = new CreateFaceLivenessSessionCommand({
    Settings: Object.keys(settings).length > 0 ? settings : undefined
  });

  const response = await client.send(command);
  return {
    sessionId: response.SessionId
  };
}

/**
 * Fetch and evaluate native AWS Face Liveness Session Results
 */
async function getAwsLivenessResults(awsSessionId) {
  const client = getRekognitionClient();
  if (!client) {
    return { livenessPassed: false, reason: 'AWS client unavailable', confidence: 0 };
  }

  try {
    const command = new GetFaceLivenessSessionResultsCommand({
      SessionId: awsSessionId
    });
    const result = await client.send(command);

    const status = result.Status;
    const confidence = result.Confidence || 0;
    const referenceImageBytes = result.ReferenceImage?.Bytes || null;

    if (status === 'SUCCEEDED' && confidence >= LIVENESS_CONFIDENCE_THRESHOLD) {
      return {
        livenessPassed: true,
        confidence,
        status,
        referenceImageBytes
      };
    }

    return {
      livenessPassed: false,
      confidence,
      status,
      reason: `AWS Face Liveness check did not pass (Status: ${status}, Confidence: ${confidence.toFixed(1)}%)`
    };
  } catch (err) {
    console.warn('[AWS Liveness Error]:', err.message);
    return {
      livenessPassed: false,
      reason: `AWS Liveness error: ${err.message}`,
      confidence: 0
    };
  }
}

/**
 * Evaluate active challenge liveness across primary frontal and secondary pose captures.
 * Fails closed if any quality or pose delta threshold is unmet.
 */
async function evaluateChallengeLiveness({
  client,
  primaryBuffer,
  secondaryBuffer,
  requiredPose = 'TURN_RIGHT'
}) {
  let livenessPassed = false; // MUST default to false

  if (!primaryBuffer || primaryBuffer.length < 300) {
    return { livenessPassed: false, reason: 'Invalid primary selfie image.' };
  }

  if (!secondaryBuffer || secondaryBuffer.length < 300) {
    return {
      livenessPassed: false,
      reason: 'Anti-spoofing requires both frontal and angled challenge poses. Single photo is not permitted.'
    };
  }

  // 1. Evaluate Primary Frontal Pose
  const primDetectRes = await client.send(new DetectFacesCommand({
    Image: { Bytes: primaryBuffer },
    Attributes: ['ALL']
  }));
  const primFaces = primDetectRes.FaceDetails || [];

  if (primFaces.length === 0) {
    return { livenessPassed: false, reason: 'No face detected in frontal selfie. Ensure your face is centered in good lighting.' };
  }
  if (primFaces.length > 1) {
    return { livenessPassed: false, reason: 'Multiple faces detected in frontal selfie. Ensure only you are in frame.' };
  }

  const primaryFace = primFaces[0];
  const primConf = primaryFace.Confidence || 0;
  const primEyesOpen = primaryFace.EyesOpen?.Value === true;
  const primEyeConf = primaryFace.EyesOpen?.Confidence || 0;
  const primPose = primaryFace.Pose || { Pitch: 0, Roll: 0, Yaw: 0 };
  const primBox = primaryFace.BoundingBox || { Width: 0, Height: 0 };

  if (primConf < MIN_FACE_DETECTION_CONFIDENCE) {
    return { livenessPassed: false, reason: `Face detection quality insufficient (${primConf.toFixed(0)}% < ${MIN_FACE_DETECTION_CONFIDENCE}%).` };
  }
  if (!primEyesOpen || primEyeConf < MIN_EYES_OPEN_CONFIDENCE) {
    return { livenessPassed: false, reason: 'Eyes must be clearly open and facing the camera.' };
  }
  if (primBox.Width < 0.12 || primBox.Height < 0.12) {
    return { livenessPassed: false, reason: 'Face is too far from camera. Move closer to the center of the frame.' };
  }

  // 2. Evaluate Secondary Challenge Pose
  const secDetectRes = await client.send(new DetectFacesCommand({
    Image: { Bytes: secondaryBuffer },
    Attributes: ['ALL']
  }));
  const secFaces = secDetectRes.FaceDetails || [];

  if (secFaces.length === 0) {
    return { livenessPassed: false, reason: 'No face detected in secondary challenge pose.' };
  }
  if (secFaces.length > 1) {
    return { livenessPassed: false, reason: 'Multiple faces detected in challenge pose.' };
  }

  const secFace = secFaces[0];
  const secConf = secFace.Confidence || 0;
  const secPose = secFace.Pose || { Pitch: 0, Roll: 0, Yaw: 0 };

  if (secConf < MIN_FACE_DETECTION_CONFIDENCE) {
    return { livenessPassed: false, reason: `Challenge pose face detection quality insufficient (${secConf.toFixed(0)}%).` };
  }

  const yawDelta = (secPose.Yaw || 0) - (primPose.Yaw || 0);
  const pitchDelta = (secPose.Pitch || 0) - (primPose.Pitch || 0);
  const absYawDelta = Math.abs(yawDelta);
  const absPitchDelta = Math.abs(pitchDelta);

  console.log(`[Anti-Spoofing Challenge] Required: ${requiredPose}, Measured Yaw Δ=${yawDelta.toFixed(1)}°, Pitch Δ=${pitchDelta.toFixed(1)}°`);

  let challengeSatisfied = false;

  if (requiredPose === 'TURN_RIGHT') {
    // Turning head to user's right produces negative or positive yaw depending on mirroring
    challengeSatisfied = absYawDelta >= MIN_YAW_DELTA_DEGREES;
  } else if (requiredPose === 'TURN_LEFT') {
    challengeSatisfied = absYawDelta >= MIN_YAW_DELTA_DEGREES;
  } else if (requiredPose === 'TILT_UP') {
    challengeSatisfied = absPitchDelta >= MIN_PITCH_DELTA_DEGREES;
  } else {
    challengeSatisfied = absYawDelta >= MIN_YAW_DELTA_DEGREES || absPitchDelta >= MIN_PITCH_DELTA_DEGREES;
  }

  if (!challengeSatisfied) {
    return {
      livenessPassed: false,
      reason: `Anti-spoofing challenge failed: Insufficient head rotation detected (Yaw Δ=${absYawDelta.toFixed(1)}° < ${MIN_YAW_DELTA_DEGREES}°). Please turn your head slightly as prompted.`
    };
  }

  livenessPassed = true;
  return {
    livenessPassed: true,
    yawDelta: absYawDelta,
    pitchDelta: absPitchDelta,
    confidence: primConf
  };
}

/**
 * Authoritative Face Comparison against user's server-persisted reference photos.
 * Compares live image against each reference photo.
 */
async function compareLiveFaceWithReferencePhotos({ client, liveFaceBuffer, referencePhotos = [] }) {
  let faceMatchPassed = false; // MUST default to false
  let highestSimilarity = 0;
  let matchedPhotoIndex = -1;

  if (!referencePhotos || referencePhotos.length === 0) {
    return {
      faceMatchPassed: false,
      similarity: 0,
      reason: 'No server-side reference profile photos found for identity comparison.'
    };
  }

  console.log(`[AWS Rekognition] Comparing live face against ${referencePhotos.length} authoritative reference photo(s)...`);

  for (let i = 0; i < referencePhotos.length; i++) {
    const photoUrl = referencePhotos[i];
    const refBuffer = await getBufferFromImageAsync(photoUrl);

    if (!refBuffer || refBuffer.length < 300) {
      console.warn(`[AWS Rekognition] Reference photo #${i + 1} could not be buffered, skipping.`);
      continue;
    }

    try {
      const compareCmd = new CompareFacesCommand({
        SourceImage: { Bytes: liveFaceBuffer },
        TargetImage: { Bytes: refBuffer },
        SimilarityThreshold: FACE_MATCH_THRESHOLD
      });

      const compareRes = await client.send(compareCmd);
      const matches = compareRes.FaceMatches || [];

      if (matches.length > 0) {
        const topMatch = matches[0];
        const sim = topMatch.Similarity || 0;
        if (sim >= FACE_MATCH_THRESHOLD && sim > highestSimilarity) {
          highestSimilarity = sim;
          matchedPhotoIndex = i;
          faceMatchPassed = true;
        }
      }
    } catch (cmpErr) {
      console.warn(`[AWS Rekognition] Reference photo #${i + 1} compare error:`, cmpErr.message);
    }
  }

  if (faceMatchPassed) {
    console.log(`[AWS Rekognition] ✓ Face match APPROVED against photo #${matchedPhotoIndex + 1} with similarity ${highestSimilarity.toFixed(1)}% (>= ${FACE_MATCH_THRESHOLD}%)`);
    return {
      faceMatchPassed: true,
      similarity: highestSimilarity / 100,
      similarityPercentage: highestSimilarity
    };
  }

  return {
    faceMatchPassed: false,
    similarity: highestSimilarity / 100,
    similarityPercentage: highestSimilarity,
    reason: `Face mismatch: Live face does not match your stored profile photos (Highest similarity: ${highestSimilarity.toFixed(1)}% < ${FACE_MATCH_THRESHOLD}%).`
  };
}

/**
 * Main Authoritative Biometric Verification Engine
 * 
 * Enforces:
 * 1. Fail closed on all errors, timeouts, and missing data.
 * 2. verified = livenessPassed === true && faceMatchPassed === true.
 * 3. Authoritative reference photos strictly supplied from server database.
 */
async function verifyBiometrics({
  session,
  selfieImage,
  secondaryPoseImage,
  referencePhotos = [],
  awsLivenessSessionId
}) {
  // Fail closed if AWS is unconfigured
  if (!isAwsConfigured()) {
    return {
      isVerified: false,
      livenessPassed: false,
      faceMatchPassed: false,
      status: 'UNAVAILABLE',
      reason: 'AWS Rekognition credentials (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION) are not configured on the server.'
    };
  }

  const client = getRekognitionClient();
  if (!client) {
    return {
      isVerified: false,
      livenessPassed: false,
      faceMatchPassed: false,
      status: 'FAILED',
      reason: 'Failed to initialize AWS Rekognition client.'
    };
  }

  let livenessPassed = false;
  let livenessDetails = {};
  let liveFaceBuffer = null;

  // ── Step 1: Liveness Evaluation ───────────────────────────────────────────
  if (awsLivenessSessionId) {
    const awsRes = await getAwsLivenessResults(awsLivenessSessionId);
    if (!awsRes.livenessPassed) {
      return {
        isVerified: false,
        livenessPassed: false,
        faceMatchPassed: false,
        status: 'FAILED',
        reason: awsRes.reason || 'AWS Face Liveness check failed.'
      };
    }
    livenessPassed = true;
    livenessDetails = awsRes;
    liveFaceBuffer = awsRes.referenceImageBytes;
  } else {
    // Active challenge multi-frame evaluation
    const primBuf = await getBufferFromImageAsync(selfieImage);
    const secBuf = await getBufferFromImageAsync(secondaryPoseImage);
    liveFaceBuffer = primBuf;

    const challengeRes = await evaluateChallengeLiveness({
      client,
      primaryBuffer: primBuf,
      secondaryBuffer: secBuf,
      requiredPose: session?.requiredPose || 'TURN_RIGHT'
    });

    if (!challengeRes.livenessPassed) {
      return {
        isVerified: false,
        livenessPassed: false,
        faceMatchPassed: false,
        status: 'FAILED',
        reason: challengeRes.reason || 'Liveness anti-spoofing challenge failed.'
      };
    }

    livenessPassed = true;
    livenessDetails = challengeRes;
  }

  // ── Step 2: Server-Authoritative Face Matching ────────────────────────────
  if (!liveFaceBuffer || liveFaceBuffer.length < 300) {
    return {
      isVerified: false,
      livenessPassed,
      faceMatchPassed: false,
      status: 'FAILED',
      reason: 'Missing live verified face buffer for identity comparison.'
    };
  }

  const matchRes = await compareLiveFaceWithReferencePhotos({
    client,
    liveFaceBuffer,
    referencePhotos
  });

  const faceMatchPassed = matchRes.faceMatchPassed === true;

  // ── Step 3: Final Security Decision ───────────────────────────────────────
  const isVerified = livenessPassed === true && faceMatchPassed === true;

  if (isVerified) {
    return {
      isVerified: true,
      livenessPassed: true,
      faceMatchPassed: true,
      status: 'VERIFIED',
      similarityScore: matchRes.similarity,
      similarityPercentage: matchRes.similarityPercentage,
      reason: 'Biometric liveness and face match successfully verified.'
    };
  }

  return {
    isVerified: false,
    livenessPassed,
    faceMatchPassed,
    status: 'FAILED',
    similarityScore: matchRes.similarity || 0,
    reason: matchRes.reason || 'Biometric verification failed.'
  };
}

module.exports = {
  verifyBiometrics,
  startAwsLivenessSession,
  getAwsLivenessResults,
  isAwsConfigured,
  FACE_MATCH_THRESHOLD,
  LIVENESS_CONFIDENCE_THRESHOLD
};
