// License gate: STUB (PicPangolin 0.1.0).
//
// TODO(license): RenameCheetah validates "name + key" with an HMAC-SHA256 of the lower-cased name
// keyed by a private salt kept in a gitignored license.js, with keys made by a gitignored
// generate_license_key.py. Neither is copied here on purpose. Before release, create a NEW salt
// (not RenameCheetah's), keep license.js and the key generator out of git, and implement
// expectedLicenseKey()/isValidLicense() the same way. Until then everything is unlocked.

function isValidLicense(_key, _userName) {
  return true; // TODO(license): real check
}

function getTesseractPath(configured) {
  return require("./lib/ocr").findTesseractCli(configured);
}

module.exports = { isValidLicense, getTesseractPath };
