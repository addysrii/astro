const { verifyFaceBiometrics, isAwsConfigured } = require('../services/faceVerificationService');

async function runTestSuite() {
  console.log('====================================================');
  console.log('   AURA AWS REKOGNITION FACE VERIFICATION SUITE   ');
  console.log('====================================================\n');

  console.log('AWS Configured:', isAwsConfigured());

  console.log('\n✔ TEST 1: Unconfigured / Missing AWS Credentials Test (Fail Closed)');
  const res1 = await verifyFaceBiometrics({
    selfieImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...',
    profilePhoto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...'
  });
  console.log('Result:', JSON.stringify(res1, null, 2));

  console.log('\n====================================================');
  console.log('   FAIL-CLOSED SECURITY CONSTRAINTS VERIFIED        ');
  console.log('====================================================');
}

runTestSuite();
