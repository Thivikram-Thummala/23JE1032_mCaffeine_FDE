const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePoDate,
  parseMoneyToPaise,
  validatePo,
} = require('../src/services/validator');

test('parseMoneyToPaise parses ₹, Rs., INR, and plain comma formats identically', () => {
  assert.equal(parseMoneyToPaise('₹1,24,500.00'), 12450000);
  assert.equal(parseMoneyToPaise('Rs. 124500'), 12450000);
  assert.equal(parseMoneyToPaise('INR 1,24,500'), 12450000);
  assert.equal(parseMoneyToPaise('124,500'), 12450000);
  assert.equal(parseMoneyToPaise(124500), 12450000);
  assert.equal(parseMoneyToPaise('abc'), null);
});

test('parsePoDate normalizes DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, DD Mon YYYY, and ISO', () => {
  assert.equal(parsePoDate('15-11-2026'), '2026-11-15');
  assert.equal(parsePoDate('15/11/2026'), '2026-11-15');
  assert.equal(parsePoDate('20.11.2026'), '2026-11-20');
  assert.equal(parsePoDate('15 Nov 2026'), '2026-11-15');
  assert.equal(parsePoDate('2026-11-15'), '2026-11-15');
  assert.equal(parsePoDate('31-02-2026'), null);
});

test('validatePo passes valid PO with line items (sample 1 style)', () => {
  const result = validatePo({
    po_number: 'PO-2026-001',
    po_date: '15-11-2026',
    vendor_name: 'ABC Industries',
    document_total: '₹1,24,500.00',
    line_items: [
      { sku: 'MC-001', description: 'Body Wash', quantity: 500, unit_price: '₹120.00', line_total: '₹60,000.00' },
      { sku: 'MC-014', description: 'Scrub', quantity: 300, unit_price: '₹95.00', line_total: '₹28,500.00' },
      { sku: 'HY-203', description: 'Sunscreen', quantity: 200, unit_price: '₹180.00', line_total: '₹36,000.00' },
    ],
  });

  assert.equal(result.valid, true);
  assert.equal(result.normalized.po_date, '2026-11-15');
  assert.equal(result.normalized.document_total, 124500);
  assert.equal(result.normalized.calculated_total, 124500);
  assert.equal(result.normalized.totals_match, true);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.warnings, []);
});

test('validatePo flags PO total mismatch (sample 2 style)', () => {
  const result = validatePo({
    po_number: 'PO-2026-003',
    po_date: '20.11.2026',
    vendor_name: 'XYZ Cosmetics LLP',
    document_total: 'INR 1,42,500.00',
    line_items: [
      { sku: 'MC-001', description: 'Body Wash', quantity: 500, unit_price: 'INR 120.00', line_total: 'INR 60,000.00' },
      { sku: 'MC-014', description: 'Scrub', quantity: 300, unit_price: 'INR 95.00', line_total: 'INR 28,500.00' },
      { sku: 'HY-203', description: 'Sunscreen', quantity: 200, unit_price: 'INR 180.00', line_total: 'INR 36,000.00' },
    ],
  });

  assert.equal(result.valid, false);
  assert.equal(result.normalized.totals_match, false);
  assert.equal(result.normalized.calculated_total, 124500);
  assert.ok(result.errors.document_total);
});

test('validatePo flags line math mismatch outside ₹1 and allows within ₹1', () => {
  const withinOneRupee = validatePo({
    po_number: 'PO-TOL-1',
    po_date: '2026-11-15',
    vendor_name: 'Vendor',
    document_total: 100.5,
    line_items: [
      { sku: 'A', description: 'Item', quantity: 3, unit_price: 33.33, line_total: 100 },
    ],
  });
  assert.equal(withinOneRupee.valid, true);

  const outsideOneRupee = validatePo({
    po_number: 'PO-TOL-2',
    po_date: '2026-11-15',
    vendor_name: 'Vendor',
    document_total: 105,
    line_items: [
      { sku: 'A', description: 'Item', quantity: 3, unit_price: 33.33, line_total: 105 },
    ],
  });
  assert.equal(outsideOneRupee.valid, false);
  assert.ok(outsideOneRupee.errors.line_items[0].line_total);
});

test('validatePo warns "Line items not checked" when 0 line items', () => {
  const result = validatePo({
    po_number: 'PO-L1-1',
    po_date: '15-11-2026',
    vendor_name: 'ABC Industries',
    document_total: 50000,
    line_items: [],
  });

  assert.equal(result.valid, true);
  assert.equal(result.normalized.totals_match, false);
  assert.deepEqual(result.warnings, ['Line items not checked']);
});

test('validatePo rejects missing required fields and non-positive qty/price', () => {
  const result = validatePo({
    po_number: '',
    po_date: '',
    vendor_name: '',
    document_total: 0,
    line_items: [{ sku: 'X', quantity: -2, unit_price: 0, line_total: 100 }],
  });

  assert.equal(result.valid, false);
  assert.ok(result.errors.po_number);
  assert.ok(result.errors.po_date);
  assert.ok(result.errors.vendor_name);
  assert.ok(result.errors.document_total);
  assert.ok(result.errors.line_items[0].quantity);
  assert.ok(result.errors.line_items[0].unit_price);
});
