const nodeCrypto = require("crypto");
const { LICENSE_SALT } = require("./license.js"); // gitignored; holds the private salt

function expectedLicenseKey(userName) {
  const hmac = nodeCrypto.createHmac("sha256", LICENSE_SALT);
  hmac.update(userName.toLowerCase().trim());
  return hmac.digest("hex").slice(0, 16).toUpperCase();
}

function isValidLicense(key, userName) {
  if (!key || !userName) return false;
  return key.toUpperCase() === expectedLicenseKey(userName);
}

// Pipeline steps that need a license key.
const LOCKED_STEPS = ["watermarkImage", "ocr"];

// Returns a copy of the job with unlicensed-only steps switched off.
function gateJob(job, licensed) {
  if (licensed || !job || !job.steps) return job;
  const steps = { ...job.steps };
  for (const k of LOCKED_STEPS) if (steps[k]) steps[k] = { ...steps[k], enabled: false };
  return { ...job, steps };
}

function getGhostscriptPath(configured) {
  return require("./lib/vector").findGhostscript(configured);
}

function getTesseractPath(configured) {
  return require("./lib/ocr").findTesseractCli(configured);
}

module.exports = { expectedLicenseKey, isValidLicense, LOCKED_STEPS, gateJob, getTesseractPath, getGhostscriptPath };
