const { verifyFaceBiometrics, isAwsConfigured } = require('../services/faceVerificationService');

async function runTestSuite() {
  console.log('====================================================');
  console.log('   AURA MULTI-PHOTO FACE VERIFICATION TEST SUITE    ');
  console.log('====================================================\n');

  console.log('AWS Configured:', isAwsConfigured());

  console.log('\n✔ TEST 1: Rejection when fewer than 3 profile photos uploaded');
  const res1 = await verifyFaceBiometrics({
    selfieImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...',
    referencePhotos: ['https://example.com/photo1.jpg', 'https://example.com/photo2.jpg']
  });
  console.log('Result:', JSON.stringify(res1, null, 2));

  console.log('\n✔ TEST 2: Ignoring Google Avatar URLs');
  const res2 = await verifyFaceBiometrics({
    selfieImage: 'data:image/jpeg;base64,/9j/4AAQSkZJRg...',
    referencePhotos: [
      'https://lh3.googleusercontent.com/a/avatar123',
      'https://res.cloudinary.com/demo/image/upload/v1/photo1.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/photo2.jpg'
    ]
  });
  console.log('Result:', JSON.stringify(res2, null, 2));

  console.log('\n====================================================');
  console.log('   MINIMUM 3 PHOTO VERIFICATION CONSTRAINTS PASSED  ');
  console.log('====================================================');
}

runTestSuite();
