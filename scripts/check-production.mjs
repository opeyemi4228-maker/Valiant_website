/** Checks configuration names only; never prints secret values or contacts services. */
const errors = [];
for (const key of ['DATABASE_URL', 'NIN_HASH_SECRET', 'MEMBER_AUTH_SECRET', 'KUDISMS_API_KEY', 'KUDISMS_SENDER_ID']) {
  if (!process.env[key]) errors.push(`${key} is required`);
}
for (const key of ['NIN_HASH_SECRET', 'MEMBER_AUTH_SECRET']) {
  if (process.env[key] && process.env[key].length < 32) errors.push(`${key} must contain at least 32 characters of generated secret material`);
}
for (const [label, keys] of Object.entries({
  Monnify: ['MONNIFY_API_KEY', 'MONNIFY_SECRET_KEY', 'MONNIFY_CONTRACT_CODE'],
  LiveKit: ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'],
})) {
  if (keys.some(k => process.env[k]) && !keys.every(k => process.env[k])) errors.push(`${label} configuration is incomplete`);
}
if (process.env.MONNIFY_API_KEY && process.env.MONNIFY_BASE_URL !== 'https://api.monnify.com') errors.push('Set MONNIFY_BASE_URL=https://api.monnify.com for a live deployment');
if (process.env.MONNIFY_API_KEY?.startsWith('MK_TEST_')) errors.push('MONNIFY_API_KEY is a sandbox key; use the live key');
if (Boolean(process.env.KUDISMS_APP_NAME_CODE) !== Boolean(process.env.KUDISMS_TEMPLATE_CODE)) errors.push('Set both KUDISMS_APP_NAME_CODE and KUDISMS_TEMPLATE_CODE, or neither');
if (process.env.PREMBLY_SECRET_KEY?.startsWith('test_')) errors.push('PREMBLY_SECRET_KEY is a sandbox key; use the live secret key');
if (process.env.MONNIFY_PAYOUTS_ENABLED === 'true' && !process.env.MONNIFY_DISBURSEMENT_ACCOUNT) errors.push('Enabled payouts need MONNIFY_DISBURSEMENT_ACCOUNT');
for (const [key, why] of [
  ['PREMBLY_SECRET_KEY', 'NINs are accepted without being checked with NIMC'],
  ['CRON_SECRET', 'monthly dues are not taken on the 28th and missed payment webhooks are never reconciled'],
  ['ABLY_API_KEY', 'chats fall back to polling every few seconds'],
  ['FIREBASE_SERVICE_ACCOUNT', 'calls do not ring Android phones whose app is closed'],
  ['RESEND_API_KEY', 'members who sign up with an email get no confirmation link'],
  ['APPLE_TEAM_ID', 'invite links will not open the iPhone app'],
  ['ANDROID_CERT_SHA256', 'invite links will not open the Android app'],
]) {
  if (!process.env[key]) console.warn(`Optional: ${key} is not set, so ${why}.`);
}
if (process.env.NIN_HASH_SECRET && process.env.NIN_HASH_SECRET === process.env.MEMBER_AUTH_SECRET) {
  errors.push('MEMBER_AUTH_SECRET must differ from NIN_HASH_SECRET, so one leak does not expose both');
}
if (process.env.CRON_SECRET && process.env.CRON_SECRET.length < 32) errors.push('CRON_SECRET must contain at least 32 characters of generated secret material');
if (process.env.FORMS_WEBHOOK_URL && !process.env.FORMS_WEBHOOK_URL.startsWith('https://')) errors.push('FORMS_WEBHOOK_URL must be an https:// address: it receives members\' personal data');
if (process.env.PHONE_CODES !== 'on') console.warn('Note: PHONE_CODES is off, so app registration does not prove the member owns their phone number.');
// Rate limits key on x-real-ip / x-forwarded-for, which only Vercel's edge sets
// trustworthily. Behind any other host a client could forge them and dodge throttles.
if (!process.env.VERCEL) console.warn('Warning: this is not a Vercel environment. The site must run behind Vercel\'s edge, or another proxy that overwrites x-real-ip and x-forwarded-for, or its rate limits can be bypassed.');
if (process.env.REVIEW_PHONE || process.env.REVIEW_CODE) errors.push('Remove fixed reviewer OTP credentials before general production launch');
if (errors.length) {
  console.error('Production configuration is incomplete:\n' + errors.map(e => `- ${e}`).join('\n'));
  process.exitCode = 1;
} else console.log('Required configuration is present. Live credentials, delivery and provider permissions still require staging validation.');
