const multer = require('multer');

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DOC_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

function verifyMagicBytes(buffer, mimetype) {
  if (!buffer || buffer.length < 12) return false;
  if (mimetype === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimetype === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimetype === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  return false;
}

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (_req, file, cb) => {
    if (!IMAGE_MIMES.has(file.mimetype)) {
      return cb(new Error('Only JPEG, PNG, and WebP images are permitted.'));
    }
    return cb(null, true);
  },
});

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    if (!DOC_MIMES.has(file.mimetype)) {
      return cb(new Error('Only PDF, JPEG, PNG, and WebP verification documents are permitted.'));
    }
    return cb(null, true);
  },
});

function validateUploadedFiles(files) {
  const list = Array.isArray(files) ? files : files ? [files] : [];
  for (const f of list) {
    if (!verifyMagicBytes(f.buffer, f.mimetype)) {
      const err = new Error(`File "${f.originalname}" failed content signature verification.`);
      err.status = 400;
      throw err;
    }
  }
}

module.exports = {
  imageUpload,
  documentUpload,
  verifyMagicBytes,
  validateUploadedFiles,
};
