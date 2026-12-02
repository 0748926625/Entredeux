import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const configPath = path.join(rootDir, 'firebase-applet-config.json');
const outPath = path.join(
  rootDir,
  'android',
  'app',
  'src',
  'main',
  'res',
  'values',
  'firebase_resources.xml'
);

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

if (!fs.existsSync(configPath)) {
  console.error('firebase-applet-config.json introuvable.');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="default_web_client_id" translatable="false">${escapeXml(config.oAuthClientId)}</string>
    <string name="firebase_database_url" translatable="false">https://${escapeXml(config.projectId)}.firebaseio.com</string>
    <string name="gcm_defaultSenderId" translatable="false">${escapeXml(config.messagingSenderId)}</string>
    <string name="google_api_key" translatable="false">${escapeXml(config.apiKey)}</string>
    <string name="google_app_id" translatable="false">${escapeXml(config.appId)}</string>
    <string name="google_crash_reporting_api_key" translatable="false">${escapeXml(config.apiKey)}</string>
    <string name="google_storage_bucket" translatable="false">${escapeXml(config.storageBucket)}</string>
    <string name="project_id" translatable="false">${escapeXml(config.projectId)}</string>
</resources>
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, xml, 'utf8');
console.log('Generated Android Firebase resources at', outPath);
