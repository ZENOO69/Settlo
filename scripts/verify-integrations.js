const { env, getIntegrationStatus } = require('../src/config/env');

console.log('=== SETTLO Environment & Integration Diagnostic ===');
console.log(`NODE_ENV: ${env.nodeEnv}`);
console.log(`APP_URL:  ${env.appUrl}`);
console.log(`DATABASE: ${env.databasePath}`);
console.log('Integrations:', JSON.stringify(getIntegrationStatus(), null, 2));

const status = getIntegrationStatus();
const missing = [];
if (!status.googleMapsBrowser.configured) missing.push('GOOGLE_MAPS_BROWSER_KEY');
if (!status.googleMapsServer.configured) missing.push('GOOGLE_MAPS_SERVER_KEY');
if (!status.cloudinary.configured) missing.push('CLOUDINARY_*');
if (!status.razorpay.configured) missing.push('RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET');
if (!status.nvidiaNim.configured) missing.push('NVIDIA_API_KEY');
if (!status.email.configured) missing.push('RESEND_API_KEY');

if (missing.length > 0) {
  console.log('\nUnconfigured optional external APIs (core SQLite/Socket.IO marketplace stays functional):');
  for (const k of missing) console.log(` - ${k}`);
} else {
  console.log('\nAll external API keys are configured.');
}
