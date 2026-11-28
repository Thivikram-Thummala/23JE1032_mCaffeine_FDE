const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePdfBuffer } = require('../src/services/pdfParser');

const docsDir = path.resolve(__dirname, '../../docs');

function loadSample(filename) {
  return fs.readFileSync(path.join(docsDir, filename));
}

test('sample_1_digital.pdf: readable, header, 5 line items with wrapped MC-027, totals match', async () => {
  const result = await parsePdfBuffer(loadSample('sample_1_digital.pdf'));

  assert.equal(result.readable, true);
  assert.equal(result.extraction_method, 'text_layer');
  assert.equal(result.data.po_number, 'PO-2026-001');
  assert.equal(result.data.po_date, '2026-11-15');
  assert.equal(result.data.vendor_name, 'ABC Industries');
  assert.equal(result.data.document_total, 254200);
  assert.equal(result.data.calculated_total, 254200);
  assert.equal(result.data.totals_match, true);
  assert.equal(result.data.line_items.length, 5);
  assert.equal(
    result.data.line_items[3].description,
    'Coffee Body Scrub with Arabica Extract and Walnut Shell 250g'
  );
  assert.equal(result.validation.valid, true);
});

test('sample_2_mismatch.pdf: readable, P.O. # + INR + DD.MM.YYYY, flags PO total mismatch', async () => {
  const result = await parsePdfBuffer(loadSample('sample_2_mismatch.pdf'));

  assert.equal(result.readable, true);
  assert.equal(result.extraction_method, 'text_layer');
  assert.equal(result.data.po_number, 'PO-2026-003');
  assert.equal(result.data.po_date, '2026-11-20');
  assert.equal(result.data.vendor_name, 'XYZ Cosmetics LLP');
  assert.equal(result.data.document_total, 142500);
  assert.equal(result.data.calculated_total, 124500);
  assert.equal(result.data.totals_match, false);
  assert.equal(result.data.line_items.length, 3);
  assert.equal(result.validation.valid, false);
  assert.ok(result.validation.errors.document_total);
});

test('sample_3_resent.pdf: readable, DD Mon YYYY date, extracts duplicate PO-2026-001 for DB check', async () => {
  const result = await parsePdfBuffer(loadSample('sample_3_resent.pdf'));

  assert.equal(result.readable, true);
  assert.equal(result.extraction_method, 'text_layer');
  assert.equal(result.data.po_number, 'PO-2026-001');
  assert.equal(result.data.po_date, '2026-11-15');
  assert.equal(result.data.vendor_name, 'ABC Industries');
  assert.equal(result.data.document_total, 254200);
  assert.equal(result.data.line_items.length, 5);
  assert.equal(result.validation.valid, true);
});

test('sample_4_garbled.pdf: detected as unreadable with manual_unreadable fallback and null data', async () => {
  const result = await parsePdfBuffer(loadSample('sample_4_garbled.pdf'));

  assert.equal(result.readable, false);
  assert.equal(result.extraction_method, 'manual_unreadable');
  assert.equal(result.data, null);
  assert.ok(result.message.includes("can't be read automatically"));
  assert.ok(result.metrics.printableRatio < 0.9);
});
