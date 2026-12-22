// Prints fresh production secrets to paste into Vercel. Nothing is written to disk.
// Usage: node scripts/generate-secrets.mjs
// Run once. Do not replace keys on a live deployment: see DEPLOY_VERCEL.md.
import { randomBytes } from 'node:crypto';

console.log(`AUTH_SESSION_SECRET=${randomBytes(32).toString('hex')}`);
console.log(`FIELD_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}`);
console.log(`FIRST_RUN_SETUP_TOKEN=${randomBytes(24).toString('hex')}`);
console.log(`DEVELOPER_BOOTSTRAP_PASSWORD=A7-${randomBytes(12).toString('base64url')}`);
