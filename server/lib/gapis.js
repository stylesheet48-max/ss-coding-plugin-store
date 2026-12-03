const fs = require('node:fs');
const path = require('node:path');
const { google } = require('googleapis');

const KEY_FILE = path.resolve(__dirname, '../../data/key.json');
const gAuth = new google.auth.GoogleAuth({
  keyFile: KEY_FILE,
  scopes: ['https://www.googleapis.com/auth/androidpublisher'],
});

let gAuthClient;
let warnedMissingKey = false;

async function setAuth() {
  if (!fs.existsSync(KEY_FILE)) {
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      console.warn(`Google service account key not found at ${KEY_FILE}; Play billing sync disabled.`);
    }
    return null;
  }
  if (!gAuthClient) {
    gAuthClient = await gAuth.getClient();
    google.options({ auth: gAuthClient });
  }
  return gAuthClient;
}

module.exports = setAuth;
