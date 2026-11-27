const express = require('express');
const { pool, query } = require('../db/db');
const { authenticate, requireRole, hasRole } = require('../middleware');
const logger = require('../logger');

const router = express.Router();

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
  if (po.created_by === user.id) return true;
  if (hasRole(user, 'APPROVER') && po.status === 'SUBMITTED') return true;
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

  const [itemsResult, actionsResult] = await Promise.all([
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
  ]);

  return {
    po: poResult.rows[0],
    line_items: itemsResult.rows,
    actions: actionsResult.rows,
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

// View a single PO with line items and action history
router.get('/:id', async (req, res, next) => {
  try {
    const poId = parsePoId(req.params.id);
    if (!poId) {
      return res.status(400).json({ error: 'Invalid purchase order ID' });
    }

    const details = await fetchPoDetails(poId);
    if (!details || !canViewPo(req.user, details.po)) {
      return res.status(404).json({ error: 'Purchase order not found' });
    }

    return res.status(200).json(details);
  } catch (err) {
    return next(err);
  }
});

// Create a DRAFT PO (Creators only)
router.post('/', requireRole('CREATOR'), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const {
      po_number,
      po_date,
      vendor_name,
      document_total,
      calculated_total,
      totals_match = false,
      extraction_method = 'manual',
      line_items = [],
    } = req.body;

    await client.query('BEGIN');

    const insertPo = await client.query(
      `INSERT INTO purchase_orders (
         po_number, po_date, vendor_name, document_total, calculated_total,
         totals_match, extraction_method, status, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8)
       RETURNING *`,
      [
        normalizePoNumber(po_number),
        po_date || null,
        vendor_name ? String(vendor_name).trim() : null,
        document_total ?? null,
        calculated_total ?? null,
        Boolean(totals_match),
        extraction_method,
        req.user.id,
      ]
    );

    const po = insertPo.rows[0];

    if (Array.isArray(line_items)) {
      for (let i = 0; i < line_items.length; i += 1) {
        const item = line_items[i] || {};
        await client.query(
          `INSERT INTO po_line_items (po_id, sku, description, quantity, unit_price, line_total, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            po.id,
            item.sku ?? null,
            item.description ?? null,
            item.quantity ?? null,
            item.unit_price ?? null,
            item.line_total ?? null,
            i,
          ]
        );
      }
    }

    await client.query('COMMIT');
    const details = await fetchPoDetails(po.id);
    return res.status(201).json(details);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'This PO number already exists' });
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

    const {
      po_number,
      po_date,
      vendor_name,
      document_total,
      calculated_total,
      totals_match,
      line_items,
    } = req.body;

    await client.query(
      `UPDATE purchase_orders
       SET po_number = COALESCE($2, po_number),
           po_date = COALESCE($3, po_date),
           vendor_name = COALESCE($4, vendor_name),
           document_total = COALESCE($5, document_total),
           calculated_total = COALESCE($6, calculated_total),
           totals_match = COALESCE($7, totals_match),
           updated_at = NOW()
       WHERE id = $1`,
      [
        poId,
        po_number !== undefined ? normalizePoNumber(po_number) : null,
        po_date !== undefined ? po_date || null : null,
        vendor_name !== undefined ? String(vendor_name).trim() : null,
        document_total !== undefined ? document_total : null,
        calculated_total !== undefined ? calculated_total : null,
        totals_match !== undefined ? Boolean(totals_match) : null,
      ]
    );

    if (Array.isArray(line_items)) {
      await client.query('DELETE FROM po_line_items WHERE po_id = $1', [poId]);
      for (let i = 0; i < line_items.length; i += 1) {
        const item = line_items[i] || {};
        await client.query(
          `INSERT INTO po_line_items (po_id, sku, description, quantity, unit_price, line_total, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            poId,
            item.sku ?? null,
            item.description ?? null,
            item.quantity ?? null,
            item.unit_price ?? null,
            item.line_total ?? null,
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
      return res.status(409).json({ error: 'This PO number already exists' });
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

    if (!po.po_number || !po.po_date || !po.vendor_name || po.document_total === null) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'PO number, date, vendor, and total are required before submitting' });
    }

    const actionType = po.status === 'REJECTED' ? 'RESUBMIT' : 'SUBMIT';

    const updated = await client.query(
      `UPDATE purchase_orders
       SET status = 'SUBMITTED',
           rejection_reason = NULL,
           updated_at = NOW()
       WHERE id = $1
         AND created_by = $2
         AND status IN ('DRAFT', 'REJECTED')
       RETURNING *`,
      [poId, req.user.id]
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
