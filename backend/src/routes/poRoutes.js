const express = require('express');
const multer = require('multer');
const { pool, query } = require('../db/db');
const { authenticate, requireRole, hasRole } = require('../middleware');
const { validatePo } = require('../services/validator');
const { uploadPdf, getSignedPdfUrl, deletePdf } = require('../services/storage');
const { parsePdfBuffer } = require('../services/pdfParser');
const logger = require('../logger');

const router = express.Router();

// Multer configuration for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfName = String(file.originalname || '').toLowerCase().endsWith('.pdf');
    if (isPdfMime || isPdfName) {
      return cb(null, true);
    }
    const err = new Error('Only PDF files are allowed');
    err.status = 400;
    return cb(err);
  },
});

function handlePdfUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'PDF file must be 5 MB or less' });
    }
    return res.status(err.status || 400).json({ error: err.message || 'Invalid file upload' });
  });
}

router.use(authenticate);

function parsePoId(rawId) {
  const id = Number(rawId);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function normalizePoNumber(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function canViewPo(user, po) {
  // Creators can see their own POs in any status
  if (po.created_by === user.id) return true;
  // Approvers can see SUBMITTED POs (pending queue)
  if (hasRole(user, 'APPROVER') && po.status === 'SUBMITTED') return true;
  // Approvers can see POs they personally decided (APPROVED/REJECTED)
  if (hasRole(user, 'APPROVER') && po.decided_by === user.id) return true;
  return false;
}

async function fetchPoDetails(poId) {
  const poResult = await query(
    `SELECT po.*,
            creator.username AS creator_username,
            decider.username AS decided_by_username
     FROM purchase_orders po
     JOIN users creator ON creator.id = po.created_by
     LEFT JOIN users decider ON decider.id = po.decided_by
     WHERE po.id = $1`,
    [poId]
  );

  if (poResult.rows.length === 0) return null;

  const po = poResult.rows[0];

  const [itemsResult, actionsResult, pdfUrl] = await Promise.all([
    query(
      `SELECT id, po_id, sku, description, quantity, unit_price, line_total, sort_order
       FROM po_line_items
       WHERE po_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [poId]
    ),
    query(
      `SELECT a.id, a.po_id, a.actor_id, u.username AS actor_username, a.action, a.remark, a.created_at
       FROM po_actions a
       JOIN users u ON u.id = a.actor_id
       WHERE a.po_id = $1
       ORDER BY a.created_at ASC, a.id ASC`,
      [poId]
    ),
    po.pdf_storage_key ? getSignedPdfUrl(po.pdf_storage_key) : Promise.resolve(null),
  ]);

  const validation = validatePo({
    po_number: po.po_number,
    po_date: po.po_date,
    vendor_name: po.vendor_name,
    document_total: po.document_total,
    line_items: itemsResult.rows,
  });

  return {
    po,
    line_items: itemsResult.rows,
    actions: actionsResult.rows,
    pdf_url: pdfUrl,
    validation: {
      valid: validation.valid,
      errors: validation.errors,
      warnings: validation.warnings,
    },
  };
}

// List POs visible to the authenticated user
router.get('/', async (req, res, next) => {
  try {
    const isCreator = hasRole(req.user, 'CREATOR');
    const isApprover = hasRole(req.user, 'APPROVER');

    let whereClause = '';
    const params = [];

    if (isCreator && isApprover) {
      params.push(req.user.id);
      whereClause = `WHERE (po.created_by = $1 OR po.status = 'SUBMITTED')`;
    } else if (isCreator) {
      params.push(req.user.id);
      whereClause = `WHERE po.created_by = $1`;
    } else if (isApprover) {
      whereClause = `WHERE po.status = 'SUBMITTED'`;
    } else {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    const { rows } = await query(
      `SELECT po.*, creator.username AS creator_username
       FROM purchase_orders po
       JOIN users creator ON creator.id = po.created_by
       ${whereClause}
       ORDER BY po.updated_at DESC, po.id DESC`,
      params
    );

    return res.status(200).json({ pos: rows });
  } catch (err) {
    return next(err);
  }
});

// Approver: fetch all POs decided by them (APPROVED or REJECTED)
// Must be defined before /:id to avoid "decided" being parsed as an id
router.get('/decisions', requireRole('APPROVER'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT po.*, creator.username AS creator_username
       FROM purchase_orders po
       JOIN users creator ON creator.id = po.created_by
       WHERE po.decided_by = $1
         AND po.status IN ('APPROVED', 'REJECTED')
       ORDER BY po.decided_at DESC, po.id DESC`,
      [req.user.id]
    );

    return res.status(200).json({ pos: rows });
  } catch (err) {
    return next(err);
  }
});

// View a single PO with line items, action history, validation, and signed PDF URL
router.get('/:id', async (req, res, next) => {
  try {
    const poId = parsePoId(req.params.id);
    if (!poId) {
      return res.status(400).json({ error: 'Invalid purchase order ID' });
    }

    // Cheap access check first — avoids fetching line items, actions, signed URL
    // for POs the user has no right to see
    const accessCheck = await query(
      'SELECT id, created_by, status, decided_by FROM purchase_orders WHERE id = $1',
      [poId]
    );

    if (accessCheck.rows.length === 0 || !canViewPo(req.user, accessCheck.rows[0])) {
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    // Access confirmed — now fetch full details
    const details = await fetchPoDetails(poId);
    return res.status(200).json(details);
  } catch (err) {
    return next(err);
  }
});

// Upload a PDF PO: parse text layer -> pre-check duplicate -> store in Supabase -> create DRAFT
router.post('/upload', requireRole('CREATOR'), handlePdfUpload, async (req, res, next) => {
  if (!req.file || !req.file.buffer) {
    return res.status(400).json({ error: 'Please attach a PDF file' });
  }

  // Verify PDF magic bytes (%PDF-)
  const headerSig = req.file.buffer.subarray(0, 5).toString('ascii');
  if (headerSig !== '%PDF-') {
    return res.status(400).json({ error: 'Uploaded file is not a valid PDF' });
  }

  let uploadedStorageKey = null;
  const client = await pool.connect();

  try {
    const parsed = await parsePdfBuffer(req.file.buffer);

    // Pre-check duplicate PO number before uploading to Supabase Storage
    if (parsed.readable && parsed.data?.po_number) {
      const candidateNumber = normalizePoNumber(parsed.data.po_number);
      if (candidateNumber) {
        const dup = await query(
          'SELECT 1 FROM purchase_orders WHERE po_number = $1 LIMIT 1',
          [candidateNumber]
        );
        if (dup.rowCount > 0) {
          return res.status(409).json({
            error: 'This PO number already exists',
            validation: {
              valid: false,
              errors: { po_number: 'This PO number already exists' },
              warnings: [],
            },
          });
        }
      }
    }

    const stored = await uploadPdf({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      userId: req.user.id,
    });
    uploadedStorageKey = stored.storageKey;

    await client.query('BEGIN');

    if (parsed.readable && parsed.data) {
      const validation = validatePo(parsed.data);
      const norm = validation.normalized;

      const insertPo = await client.query(
        `INSERT INTO purchase_orders (
           po_number, po_date, vendor_name, document_total, calculated_total,
           totals_match, extraction_method, pdf_storage_key, pdf_original_name,
           status, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, 'text_layer', $7, $8, 'DRAFT', $9)
         RETURNING *`,
        [
          normalizePoNumber(norm.po_number),
          norm.po_date,
          norm.vendor_name,
          norm.document_total,
          norm.calculated_total,
          norm.totals_match,
          stored.storageKey,
          stored.originalName,
          req.user.id,
        ]
      );

      const po = insertPo.rows[0];
      for (let i = 0; i < norm.line_items.length; i += 1) {
        const item = norm.line_items[i];
        await client.query(
          `INSERT INTO po_line_items (po_id, sku, description, quantity, unit_price, line_total, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            po.id,
            item.sku,
            item.description,
            item.quantity,
            item.unit_price,
            item.line_total,
            i,
          ]
        );
      }

      await client.query('COMMIT');
      logger.info({ poId: po.id, userId: req.user.id, method: 'text_layer' }, 'PO uploaded and parsed');
      const details = await fetchPoDetails(po.id);
      return res.status(201).json({
        ...details,
        readable: true,
        message: null,
      });
    }

    // Unreadable / garbled / scanned PDF -> store file, create empty DRAFT for manual entry
    const insertUnreadable = await client.query(
      `INSERT INTO purchase_orders (
         extraction_method, pdf_storage_key, pdf_original_name, status, created_by
       )
       VALUES ('manual_unreadable', $1, $2, 'DRAFT', $3)
       RETURNING *`,
      [stored.storageKey, stored.originalName, req.user.id]
    );

    const po = insertUnreadable.rows[0];
    await client.query('COMMIT');
    logger.info({ poId: po.id, userId: req.user.id, method: 'manual_unreadable' }, 'Unreadable PDF stored for manual entry');

    const details = await fetchPoDetails(po.id);
    return res.status(201).json({
      ...details,
      readable: false,
      message: parsed.message,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (uploadedStorageKey) {
      await deletePdf(uploadedStorageKey);
    }
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'This PO number already exists',
        validation: {
          valid: false,
          errors: { po_number: 'This PO number already exists' },
          warnings: [],
        },
      });
    }
    return next(err);
  } finally {
    client.release();
  }
});

// Create a DRAFT PO (Creators only)
router.post('/', requireRole('CREATOR'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const validation = validatePo(req.body);
    const norm = validation.normalized;
    const extractionMethod = ['text_layer', 'manual', 'manual_unreadable'].includes(
      req.body.extraction_method
    )
      ? req.body.extraction_method
      : 'manual';

    await client.query('BEGIN');

    const insertPo = await client.query(
      `INSERT INTO purchase_orders (
         po_number, po_date, vendor_name, document_total, calculated_total,
         totals_match, extraction_method, status, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8)
       RETURNING *`,
      [
        normalizePoNumber(norm.po_number),
        norm.po_date,
        norm.vendor_name,
        norm.document_total,
        norm.calculated_total,
        norm.totals_match,
        extractionMethod,
        req.user.id,
      ]
    );

    const po = insertPo.rows[0];

    for (let i = 0; i < norm.line_items.length; i += 1) {
      const item = norm.line_items[i];
      await client.query(
        `INSERT INTO po_line_items (po_id, sku, description, quantity, unit_price, line_total, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          po.id,
          item.sku,
          item.description,
          item.quantity,
          item.unit_price,
          item.line_total,
          i,
        ]
      );
    }

    await client.query('COMMIT');
    const details = await fetchPoDetails(po.id);
    return res.status(201).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'This PO number already exists',
        validation: {
          valid: false,
          errors: { po_number: 'This PO number already exists' },
          warnings: [],
        },
      });
    }
    return next(err);
  } finally {
    client.release();
  }
});

// Edit a DRAFT or REJECTED PO (Creator owner only)
router.patch('/:id', requireRole('CREATOR'), async (req, res, next) => {
  const poId = parsePoId(req.params.id);
  if (!poId) {
    return res.status(400).json({ error: 'Invalid purchase order ID' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query(
      'SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [poId]
    );

    if (existing.rows.length === 0 || existing.rows[0].created_by !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const po = existing.rows[0];
    if (po.status !== 'DRAFT' && po.status !== 'REJECTED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only DRAFT or REJECTED purchase orders can be edited' });
    }

    const existingItemsRes = await client.query(
      `SELECT sku, description, quantity, unit_price, line_total
       FROM po_line_items
       WHERE po_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [poId]
    );

    const mergedInput = {
      po_number: req.body.po_number !== undefined ? req.body.po_number : po.po_number,
      po_date: req.body.po_date !== undefined ? req.body.po_date : po.po_date,
      vendor_name: req.body.vendor_name !== undefined ? req.body.vendor_name : po.vendor_name,
      document_total:
        req.body.document_total !== undefined ? req.body.document_total : po.document_total,
      line_items: Array.isArray(req.body.line_items)
        ? req.body.line_items
        : existingItemsRes.rows,
    };

    const validation = validatePo(mergedInput);
    const norm = validation.normalized;

    await client.query(
      `UPDATE purchase_orders
       SET po_number = $2,
           po_date = $3,
           vendor_name = $4,
           document_total = $5,
           calculated_total = $6,
           totals_match = $7,
           updated_at = NOW()
       WHERE id = $1`,
      [
        poId,
        normalizePoNumber(norm.po_number),
        norm.po_date,
        norm.vendor_name,
        norm.document_total,
        norm.calculated_total,
        norm.totals_match,
      ]
    );

    if (Array.isArray(req.body.line_items)) {
      await client.query('DELETE FROM po_line_items WHERE po_id = $1', [poId]);
      for (let i = 0; i < norm.line_items.length; i += 1) {
        const item = norm.line_items[i];
        await client.query(
          `INSERT INTO po_line_items (po_id, sku, description, quantity, unit_price, line_total, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            poId,
            item.sku,
            item.description,
            item.quantity,
            item.unit_price,
            item.line_total,
            i,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const details = await fetchPoDetails(poId);
    return res.status(200).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({
        error: 'This PO number already exists',
        validation: {
          valid: false,
          errors: { po_number: 'This PO number already exists' },
          warnings: [],
        },
      });
    }
    return next(err);
  } finally {
    client.release();
  }
});

// Submit (DRAFT -> SUBMITTED) or Resubmit (REJECTED -> SUBMITTED)
router.post('/:id/submit', requireRole('CREATOR'), async (req, res, next) => {
  const poId = parsePoId(req.params.id);
  if (!poId) {
    return res.status(400).json({ error: 'Invalid purchase order ID' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query(
      'SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE',
      [poId]
    );

    if (existing.rows.length === 0 || existing.rows[0].created_by !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const po = existing.rows[0];
    if (po.status !== 'DRAFT' && po.status !== 'REJECTED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only DRAFT or REJECTED purchase orders can be submitted' });
    }

    const itemsRes = await client.query(
      `SELECT sku, description, quantity, unit_price, line_total
       FROM po_line_items
       WHERE po_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [poId]
    );

    const validation = validatePo({
      po_number: po.po_number,
      po_date: po.po_date,
      vendor_name: po.vendor_name,
      document_total: po.document_total,
      line_items: itemsRes.rows,
    });

    if (!validation.valid) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: 'Please fix the highlighted errors before submitting',
        validation: {
          valid: false,
          errors: validation.errors,
          warnings: validation.warnings,
        },
      });
    }

    const actionType = po.status === 'REJECTED' ? 'RESUBMIT' : 'SUBMIT';
    const norm = validation.normalized;

    const updated = await client.query(
      `UPDATE purchase_orders
       SET status = 'SUBMITTED',
           calculated_total = $3,
           totals_match = $4,
           rejection_reason = NULL,
           updated_at = NOW()
       WHERE id = $1
         AND created_by = $2
         AND status IN ('DRAFT', 'REJECTED')
       RETURNING *`,
      [poId, req.user.id, norm.calculated_total, norm.totals_match]
    );

    if (updated.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Purchase order status changed concurrently' });
    }

    await client.query(
      `INSERT INTO po_actions (po_id, actor_id, action, remark)
       VALUES ($1, $2, $3, $4)`,
      [poId, req.user.id, actionType, req.body?.remark ? String(req.body.remark).trim() : null]
    );

    await client.query('COMMIT');
    logger.info({ poId, actorId: req.user.id, action: actionType }, 'PO submitted');

    const details = await fetchPoDetails(poId);
    return res.status(200).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

// Approve a SUBMITTED PO (Approvers only, never own PO, atomic conditional update)
router.post('/:id/approve', requireRole('APPROVER'), async (req, res, next) => {
  const poId = parsePoId(req.params.id);
  if (!poId) {
    return res.status(400).json({ error: 'Invalid purchase order ID' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query(
      'SELECT id, created_by, status FROM purchase_orders WHERE id = $1',
      [poId]
    );

    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const po = existing.rows[0];
    if (po.created_by === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'You cannot approve your own purchase order' });
    }

    if (po.status !== 'SUBMITTED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only SUBMITTED purchase orders can be approved' });
    }

    const updated = await client.query(
      `UPDATE purchase_orders
       SET status = 'APPROVED',
           decided_by = $2,
           decided_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status = 'SUBMITTED'
         AND created_by <> $2
       RETURNING *`,
      [poId, req.user.id]
    );

    if (updated.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Purchase order has already been decided' });
    }

    const remark = req.body?.remark ? String(req.body.remark).trim() : null;
    await client.query(
      `INSERT INTO po_actions (po_id, actor_id, action, remark)
       VALUES ($1, $2, 'APPROVE', $3)`,
      [poId, req.user.id, remark]
    );

    await client.query('COMMIT');
    logger.info({ poId, actorId: req.user.id }, 'PO approved');

    const details = await fetchPoDetails(poId);
    return res.status(200).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

// Reject a SUBMITTED PO (Approvers only, non-empty reason required, never own PO)
router.post('/:id/reject', requireRole('APPROVER'), async (req, res, next) => {
  const poId = parsePoId(req.params.id);
  if (!poId) {
    return res.status(400).json({ error: 'Invalid purchase order ID' });
  }

  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason) {
    return res.status(400).json({ error: 'A non-empty rejection reason is required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await client.query(
      'SELECT id, created_by, status FROM purchase_orders WHERE id = $1',
      [poId]
    );

    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    const po = existing.rows[0];
    if (po.created_by === req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'You cannot reject your own purchase order' });
    }

    if (po.status !== 'SUBMITTED') {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Only SUBMITTED purchase orders can be rejected' });
    }

    const updated = await client.query(
      `UPDATE purchase_orders
       SET status = 'REJECTED',
           rejection_reason = $3,
           decided_by = $2,
           decided_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
         AND status = 'SUBMITTED'
         AND created_by <> $2
       RETURNING *`,
      [poId, req.user.id, reason]
    );

    if (updated.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Purchase order has already been decided' });
    }

    await client.query(
      `INSERT INTO po_actions (po_id, actor_id, action, remark)
       VALUES ($1, $2, 'REJECT', $3)`,
      [poId, req.user.id, reason]
    );

    await client.query('COMMIT');
    logger.info({ poId, actorId: req.user.id }, 'PO rejected');

    const details = await fetchPoDetails(poId);
    return res.status(200).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    return next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
