require('dotenv').config({ path: __dirname + '/../.env' });
const fs = require('fs');
const path = require('path');
const {
  RekognitionClient,
  DetectFacesCommand,
  CompareFacesCommand
} = require('@aws-sdk/client-rekognition');

const coverPhotoPath = '/Users/adityasrivastava/.gemini/antigravity-ide/brain/8183b26e-51d1-4926-b97c-4d9de0abd717/.user_uploaded/media_1788188727205.png';
const liveSelfiePath = '/Users/adityasrivastava/.gemini/antigravity-ide/brain/8183b26e-51d1-4926-b97c-4d9de0abd717/.user_uploaded/media_1788188745151.png';

async function testUserBiometrics() {
  console.log('----------------------------------------------------');
  console.log('  TESTING USER BIOMETRICS WITH AWS REKOGNITION');
  console.log('----------------------------------------------------');
  console.log('AWS Region:', process.env.AWS_REGION || 'us-east-1');
  console.log('Threshold:', process.env.FACE_MATCH_THRESHOLD || '90');

  const client = new RekognitionClient({
    region: process.env.AWS_REGION || 'us-east-1',
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
    }
  });

  const coverBuffer = fs.readFileSync(coverPhotoPath);
  const selfieBuffer = fs.readFileSync(liveSelfiePath);

  console.log(`\n1. Analyzing Cover Photo (${coverBuffer.length} bytes)...`);
  const coverDetect = await client.send(new DetectFacesCommand({
    Image: { Bytes: coverBuffer },
    Attributes: ['ALL']
  }));
  const coverFaces = coverDetect.FaceDetails || [];
  console.log(`Detected ${coverFaces.length} face(s) in Cover Photo:`);
  coverFaces.forEach((f, idx) => {
    console.log(`  Face #${idx + 1}: Confidence=${f.Confidence?.toFixed(1)}%, Sunglasses=${f.Sunglasses?.Value} (${f.Sunglasses?.Confidence?.toFixed(1)}%), EyesOpen=${f.EyesOpen?.Value} (${f.EyesOpen?.Confidence?.toFixed(1)}%), Pose Yaw=${f.Pose?.Yaw?.toFixed(1)}°`);
  });

  console.log(`\n2. Analyzing Live Selfie (${selfieBuffer.length} bytes)...`);
  const selfieDetect = await client.send(new DetectFacesCommand({
    Image: { Bytes: selfieBuffer },
    Attributes: ['ALL']
  }));
  const selfieFaces = selfieDetect.FaceDetails || [];
  console.log(`Detected ${selfieFaces.length} face(s) in Live Selfie:`);
  selfieFaces.forEach((f, idx) => {
    console.log(`  Face #${idx + 1}: Confidence=${f.Confidence?.toFixed(1)}%, Sunglasses=${f.Sunglasses?.Value}, EyesOpen=${f.EyesOpen?.Value} (${f.EyesOpen?.Confidence?.toFixed(1)}%), Pose Yaw=${f.Pose?.Yaw?.toFixed(1)}°`);
  });

  console.log('\n3. Running CompareFaces (Live Selfie vs Cover Photo)...');
  const compareCmd = new CompareFacesCommand({
    SourceImage: { Bytes: selfieBuffer },
    TargetImage: { Bytes: coverBuffer },
    SimilarityThreshold: 0 // Fetch exact similarity even if lower
  });

  const compareRes = await client.send(compareCmd);
  const matches = compareRes.FaceMatches || [];
  const unmatched = compareRes.UnmatchedFaces || [];

  console.log(`\nCompareFaces Results:`);
  console.log(`  Face Matches Count: ${matches.length}`);
  if (matches.length > 0) {
    matches.forEach((m, idx) => {
      console.log(`  ✓ Match #${idx + 1}: Similarity = ${m.Similarity?.toFixed(2)}% (Confidence = ${m.Face?.Confidence?.toFixed(1)}%)`);
    });
  } else {
    console.log(`  ✕ No match found above threshold.`);
  }

  console.log(`  Unmatched Faces Count: ${unmatched.length}`);
  unmatched.forEach((u, idx) => {
    console.log(`  Unmatched Face #${idx + 1}: Confidence = ${u.Confidence?.toFixed(1)}%`);
  });
}

testUserBiometrics().catch(err => {
  console.error('Error testing biometrics:', err);
});
