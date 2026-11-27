const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const logger = require('../logger');

let cachedClient = null;

function getStorageConfig() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;
  const bucket = process.env.SUPABASE_BUCKET;

  if (!supabaseUrl || !supabaseSecretKey || !bucket) {
    throw new Error('Supabase storage environment variables are not configured');
  }

  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseSecretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  return { client: cachedClient, bucket };
}

function sanitizeFileName(name = 'document.pdf') {
  const base = String(name)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 80);
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

async function uploadPdf({ buffer, originalName, userId, contentType = 'application/pdf' }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('PDF buffer is empty');
  }

  const { client, bucket } = getStorageConfig();
  const safeName = sanitizeFileName(originalName);
  const storageKey = `pos/${userId || 'anon'}/${Date.now()}-${crypto.randomUUID()}-${safeName}`;

  const { error } = await client.storage.from(bucket).upload(storageKey, buffer, {
    contentType,
    upsert: false,
  });

  if (error) {
    logger.error({ err: error.message, storageKey }, 'Supabase PDF upload failed');
    throw new Error('Failed to store PDF file');
  }

  logger.info({ storageKey, sizeBytes: buffer.length }, 'PDF uploaded to Supabase storage');
  return { storageKey, originalName: originalName || safeName };
}

async function getSignedPdfUrl(storageKey, expiresInSeconds = 300) {
  if (!storageKey) return null;

  const { client, bucket } = getStorageConfig();
  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUrl(storageKey, expiresInSeconds);

  if (error || !data?.signedUrl) {
    logger.error({ err: error?.message, storageKey }, 'Failed to generate signed PDF URL');
    throw new Error('Failed to generate PDF download link');
  }

  return data.signedUrl;
}

async function deletePdf(storageKey) {
  if (!storageKey) return true;

  try {
    const { client, bucket } = getStorageConfig();
    const { error } = await client.storage.from(bucket).remove([storageKey]);
    if (error) {
      logger.error({ err: error.message, storageKey }, 'Rollback PDF delete failed');
      return false;
    }
    logger.info({ storageKey }, 'PDF deleted from Supabase storage');
    return true;
  } catch (err) {
    logger.error({ err: err.message, storageKey }, 'Rollback PDF delete threw error');
    return false;
  }
}

module.exports = {
  uploadPdf,
  getSignedPdfUrl,
  deletePdf,
};
