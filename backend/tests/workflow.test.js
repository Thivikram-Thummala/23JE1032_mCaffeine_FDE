const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const { pool } = require('../src/db/db');
const { deletePdf } = require('../src/services/storage');

const docsDir = path.resolve(__dirname, '../../docs');

let server;
let baseUrl;
const createdPos = [];

async function loginAs(identifier, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200, `Expected 200 login for ${identifier}`);
  return res.json();
}

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  for (const item of createdPos) {
    await pool.query('DELETE FROM purchase_orders WHERE id = $1', [item.id]);
    if (item.pdf_storage_key) {
      await deletePdf(item.pdf_storage_key);
    }
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await pool.end();
});

test('Full API workflow: auth, PDF upload + duplicate check, isolation, validation, self-approval ban, reject & approve', async () => {
  // 1. Unauthenticated -> 401
  const unauthRes = await fetch(`${baseUrl}/api/pos`);
  assert.equal(unauthRes.status, 401);

  const c1 = await loginAs('creator1', 'Creator1@2026');
  const c2 = await loginAs('creator2', 'Creator2@2026');
  const a1 = await loginAs('approver1', 'Approver1@2026');
  const l1 = await loginAs('lead1', 'Lead1@2026');

  // Verify /api/auth/me returns fresh roles
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${l1.token}` },
  });
  assert.equal(meRes.status, 200);
  const meData = await meRes.json();
  assert.deepEqual(meData.user.roles.slice().sort(), ['APPROVER', 'CREATOR']);

  // 2. PDF upload (201) + duplicate PO rejection (409)
  const existingPo1 = await pool.query(
    "SELECT id FROM purchase_orders WHERE po_number = 'PO-2026-001' LIMIT 1"
  );

  const uploadPdfFile = async (token, filename) => {
    const form = new FormData();
    const buf = fs.readFileSync(path.join(docsDir, filename));
    form.append('file', new Blob([buf], { type: 'application/pdf' }), filename);
    return fetch(`${baseUrl}/api/pos/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  };

  if (existingPo1.rowCount === 0) {
    const uploadRes = await uploadPdfFile(c1.token, 'sample_1_digital.pdf');
    assert.equal(uploadRes.status, 201);
    const uploaded = await uploadRes.json();
    createdPos.push(uploaded.po);
    assert.equal(uploaded.readable, true);
    assert.equal(uploaded.po.po_number, 'PO-2026-001');
  } else {
    const garbledRes = await uploadPdfFile(c1.token, 'sample_4_garbled.pdf');
    assert.equal(garbledRes.status, 201);
    const garbled = await garbledRes.json();
    createdPos.push(garbled.po);
    assert.equal(garbled.readable, false);
    assert.equal(garbled.po.extraction_method, 'manual_unreadable');
  }

  // Re-sent copy of PO-2026-001 must be rejected with 409
  const dupRes = await uploadPdfFile(c1.token, 'sample_3_resent.pdf');
  assert.equal(dupRes.status, 409);

  // 3. Create DRAFT with mismatched total (validator blocks submit with 400)
  const uniquePoNumber = `TEST-WF-${Date.now()}`;
  const createRes = await fetch(`${baseUrl}/api/pos`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${l1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      po_number: uniquePoNumber,
      po_date: '15-11-2026',
      vendor_name: 'Workflow Test Vendor',
      document_total: 99999,
      line_items: [
        { sku: 'T-1', description: 'Test Item', quantity: 10, unit_price: 100, line_total: 1000 },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  createdPos.push(created.po);
  assert.equal(created.validation.valid, false);

  // Creator isolation: creator2 cannot view or edit lead1's PO -> 404
  const c2View = await fetch(`${baseUrl}/api/pos/${created.po.id}`, {
    headers: { Authorization: `Bearer ${c2.token}` },
  });
  assert.equal(c2View.status, 404);

  const c2Patch = await fetch(`${baseUrl}/api/pos/${created.po.id}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${c2.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ vendor_name: 'Unauthorized' }),
  });
  assert.equal(c2Patch.status, 404);

  // Submit while invalid -> 400
  const badSubmit = await fetch(`${baseUrl}/api/pos/${created.po.id}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${l1.token}` },
  });
  assert.equal(badSubmit.status, 400);

  // Fix document_total via PATCH -> valid, then submit -> 200 SUBMITTED
  const fixRes = await fetch(`${baseUrl}/api/pos/${created.po.id}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${l1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ document_total: 1000 }),
  });
  assert.equal(fixRes.status, 200);
  const fixed = await fixRes.json();
  assert.equal(fixed.validation.valid, true);

  const submitRes = await fetch(`${baseUrl}/api/pos/${created.po.id}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${l1.token}` },
  });
  assert.equal(submitRes.status, 200);
  assert.equal((await submitRes.json()).po.status, 'SUBMITTED');

  // 4. Self-approval ban: lead1 gets 403 on their own PO
  const selfApprove = await fetch(`${baseUrl}/api/pos/${created.po.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${l1.token}` },
  });
  assert.equal(selfApprove.status, 403);

  // 5. Reject with blank reason -> 400; with reason -> 200 REJECTED
  const blankReject = await fetch(`${baseUrl}/api/pos/${created.po.id}/reject`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${a1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ reason: '   ' }),
  });
  assert.equal(blankReject.status, 400);

  const rejectRes = await fetch(`${baseUrl}/api/pos/${created.po.id}/reject`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${a1.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ reason: 'Unit price needs verification' }),
  });
  assert.equal(rejectRes.status, 200);
  const rejected = await rejectRes.json();
  assert.equal(rejected.po.status, 'REJECTED');
  assert.equal(rejected.po.rejection_reason, 'Unit price needs verification');

  // 6. Creator resubmits -> SUBMITTED, then approver1 approves -> APPROVED (final)
  const resubmitRes = await fetch(`${baseUrl}/api/pos/${created.po.id}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${l1.token}` },
  });
  assert.equal(resubmitRes.status, 200);
  assert.equal((await resubmitRes.json()).po.status, 'SUBMITTED');

  const approveRes = await fetch(`${baseUrl}/api/pos/${created.po.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a1.token}` },
  });
  assert.equal(approveRes.status, 200);
  const approved = await approveRes.json();
  assert.equal(approved.po.status, 'APPROVED');
  assert.deepEqual(
    approved.actions.map((a) => a.action),
    ['SUBMIT', 'REJECT', 'RESUBMIT', 'APPROVE']
  );

  // Second approve -> 409
  const doubleApprove = await fetch(`${baseUrl}/api/pos/${created.po.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${a1.token}` },
  });
  assert.equal(doubleApprove.status, 409);
});
