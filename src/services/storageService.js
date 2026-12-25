const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const cloudinary = require('cloudinary').v2;
const { env, getIntegrationStatus } = require('../config/env');

let cloudinaryConfigured = false;

function ensureCloudinary() {
  if (cloudinaryConfigured) return true;
  const status = getIntegrationStatus().cloudinary;
  if (!status.configured) return false;
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
  cloudinaryConfigured = true;
  return true;
}

function extForMime(mime) {
  switch (mime) {
    case 'image/jpeg': return '.jpg';
    case 'image/png': return '.png';
    case 'image/webp': return '.webp';
    case 'application/pdf': return '.pdf';
    default: return '.bin';
  }
}

function uploadStreamToCloudinary(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) return reject(error);
      return resolve(result);
    });
    Readable.from(buffer).pipe(stream);
  });
}

async function storePublicImage(file, folder = 'general') {
  const safeFolder = folder.replace(/[^a-zA-Z0-9/_-]/g, '');
  if (ensureCloudinary()) {
    const res = await uploadStreamToCloudinary(file.buffer, {
      folder: `settlo/${safeFolder}`,
      resource_type: 'image',
      transformation: [{ quality: 'auto', fetch_format: 'auto' }],
    });
    return {
      url: res.secure_url,
      publicId: res.public_id,
      storageMode: 'cloudinary',
    };
  }

  const dir = path.join(env.publicUploadDir, safeFolder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extForMime(file.mimetype)}`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, file.buffer);
  return {
    url: `/uploads/${safeFolder}/${filename}`,
    publicId: null,
    storageMode: 'local_public',
  };
}

async function storePrivateDocument(file, providerId) {
  if (ensureCloudinary()) {
    const res = await uploadStreamToCloudinary(file.buffer, {
      folder: `settlo/private_docs/provider_${providerId}`,
      resource_type: 'auto',
      type: 'authenticated',
    });
    return {
      storageMode: 'cloudinary_authenticated',
      storagePathOrPublicId: res.public_id,
    };
  }

  const dir = path.join(env.privateUploadDir, `provider_${providerId}`);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${extForMime(file.mimetype)}`;
  const relPath = path.join(`provider_${providerId}`, filename);
  fs.writeFileSync(path.join(env.privateUploadDir, relPath), file.buffer);
  return {
    storageMode: 'local_private',
    storagePathOrPublicId: relPath,
  };
}

function getSignedPrivateDocumentUrl(publicId) {
  if (!ensureCloudinary()) return null;
  return cloudinary.url(publicId, {
    type: 'authenticated',
    sign_url: true,
    secure: true,
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
}

function resolveLocalPrivatePath(relPath) {
  const safeBase = path.resolve(env.privateUploadDir);
  const resolved = path.resolve(safeBase, relPath);
  if (!resolved.startsWith(safeBase + path.sep)) {
    throw new Error('Invalid private document path');
  }
  return resolved;
}

module.exports = {
  storePublicImage,
  storePrivateDocument,
  getSignedPrivateDocumentUrl,
  resolveLocalPrivatePath,
};
