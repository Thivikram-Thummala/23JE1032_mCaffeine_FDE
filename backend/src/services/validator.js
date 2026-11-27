const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function isValidCalendarDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function formatIsoDate(year, month, day) {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses ISO (YYYY-MM-DD), DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY, DD Mon YYYY, or Date
 * into ISO YYYY-MM-DD. Returns null if invalid.
 */
function parsePoDate(value) {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return formatIsoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }

  const str = String(value).trim();
  if (!str) return null;

  // YYYY-MM-DD (or ISO timestamp starting with YYYY-MM-DD)
  let match = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return isValidCalendarDate(year, month, day) ? formatIsoDate(year, month, day) : null;
  }

  // DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY
  match = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    return isValidCalendarDate(year, month, day) ? formatIsoDate(year, month, day) : null;
  }

  // DD Mon YYYY / DD Month YYYY (e.g. "15 Nov 2026")
  match = str.match(/^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = MONTHS[match[2].toLowerCase()];
    const year = Number(match[3]);
    return month && isValidCalendarDate(year, month, day)
      ? formatIsoDate(year, month, day)
      : null;
  }

  return null;
}

/**
 * Parses currency strings like "₹1,24,500.00", "Rs. 124500", "INR 1,24,500", "124,500"
 * or numbers into exact integer paise. Returns null if invalid.
 */
function parseMoneyToPaise(value) {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.round(value * 100);
  }

  let str = String(value).trim();
  if (!str) return null;

  // Strip currency prefixes/symbols (₹, Rs., Rs, INR) and whitespace/commas
  str = str
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/₹/g, '')
    .replace(/,/g, '')
    .trim();

  if (!/^-?\d+(?:\.\d+)?$/.test(str)) return null;

  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, decPart = ''] = unsigned.split('.');

  const paddedDec = (decPart + '000').slice(0, 3);
  const twoDec = Number(paddedDec.slice(0, 2));
  const roundDigit = Number(paddedDec[2]);

  let paise = Number(intPart) * 100 + twoDec + (roundDigit >= 5 ? 1 : 0);
  if (negative) paise = -paise;

  return Number.isSafeInteger(paise) ? paise : null;
}

function paiseToRupees(paise) {
  if (paise === null || paise === undefined) return null;
  return Number((paise / 100).toFixed(2));
}

function parseNumberValue(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const cleaned = String(value).replace(/,/g, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function formatRupees(paise) {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Validates and normalizes a PO payload (from PDF parser, form edit, or DB rows).
 * Recomputes calculated_total and totals_match on the server using integer paise.
 */
function validatePo(input = {}) {
  const errors = {};
  const warnings = [];
  const lineItemErrors = {};

  const poNumber = typeof input.po_number === 'string' ? input.po_number.trim() : '';
  if (!poNumber) {
    errors.po_number = 'PO number is required';
  }

  const poDate = parsePoDate(input.po_date);
  if (!poDate) {
    errors.po_date = 'Valid PO date is required';
  }

  const vendorName = typeof input.vendor_name === 'string' ? input.vendor_name.trim() : '';
  if (!vendorName) {
    errors.vendor_name = 'Vendor name is required';
  }

  const documentTotalPaise = parseMoneyToPaise(input.document_total);
  if (documentTotalPaise === null || documentTotalPaise <= 0) {
    errors.document_total = 'PO total must be a positive amount';
  }

  const rawItems = Array.isArray(input.line_items) ? input.line_items : [];
  const normalizedItems = [];
  let calculatedTotalPaise = 0;
  let allLineTotalsValid = true;

  for (let i = 0; i < rawItems.length; i += 1) {
    const item = rawItems[i] || {};
    const itemErr = {};

    const sku = item.sku !== undefined && item.sku !== null ? String(item.sku).trim() : '';
    const description =
      item.description !== undefined && item.description !== null
        ? String(item.description).trim()
        : '';

    const quantity = parseNumberValue(item.quantity);
    if (quantity === null || quantity <= 0) {
      itemErr.quantity = 'Quantity must be positive';
    }

    const unitPricePaise = parseMoneyToPaise(item.unit_price);
    if (unitPricePaise === null || unitPricePaise <= 0) {
      itemErr.unit_price = 'Unit price must be positive';
    }

    const lineTotalPaise = parseMoneyToPaise(item.line_total);
    if (lineTotalPaise === null || lineTotalPaise <= 0) {
      itemErr.line_total = 'Line total must be positive';
      allLineTotalsValid = false;
    } else {
      calculatedTotalPaise += lineTotalPaise;
    }

    if (quantity !== null && quantity > 0 && unitPricePaise !== null && unitPricePaise > 0 && lineTotalPaise !== null && lineTotalPaise > 0) {
      const expectedPaise = Math.round(quantity * unitPricePaise);
      if (Math.abs(expectedPaise - lineTotalPaise) > 100) {
        itemErr.line_total = `Line total (${formatRupees(lineTotalPaise)}) does not match qty × unit price (${formatRupees(expectedPaise)}) within ₹1`;
      }
    }

    if (Object.keys(itemErr).length > 0) {
      lineItemErrors[i] = itemErr;
    }

    normalizedItems.push({
      sku: sku || null,
      description: description || null,
      quantity,
      unit_price: paiseToRupees(unitPricePaise),
      line_total: paiseToRupees(lineTotalPaise),
    });
  }

  if (Object.keys(lineItemErrors).length > 0) {
    errors.line_items = lineItemErrors;
  }

  let totalsMatch = false;
  let calculatedTotal = null;

  if (rawItems.length === 0) {
    warnings.push('Line items not checked');
  } else if (allLineTotalsValid) {
    calculatedTotal = paiseToRupees(calculatedTotalPaise);
    if (documentTotalPaise !== null && documentTotalPaise > 0) {
      totalsMatch = Math.abs(calculatedTotalPaise - documentTotalPaise) <= 100;
      if (!totalsMatch && !errors.document_total) {
        errors.document_total = `PO total (${formatRupees(documentTotalPaise)}) does not match sum of line items (${formatRupees(calculatedTotalPaise)}) within ₹1`;
      }
    }
  } else {
    calculatedTotal = paiseToRupees(calculatedTotalPaise);
  }

  return {
    valid: Object.keys(errors).length === 0,
    normalized: {
      po_number: poNumber || null,
      po_date: poDate,
      vendor_name: vendorName || null,
      document_total: paiseToRupees(documentTotalPaise),
      calculated_total: calculatedTotal,
      totals_match: totalsMatch,
      line_items: normalizedItems,
    },
    errors,
    warnings,
  };
}

module.exports = {
  parsePoDate,
  parseMoneyToPaise,
  paiseToRupees,
  validatePo,
};
