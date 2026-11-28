const TOKEN_KEY = 'po_auth_token';
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

async function request(path, options = {}) {
  const token = getToken();
  const headers = {
    ...(options.headers || {}),
  };

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function login(identifier, password) {
  const data = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier, password }),
  });

  if (data?.token) {
    setToken(data.token);
  }
  return data;
}

export async function getMe() {
  if (!getToken()) {
    return null;
  }

  try {
    const data = await request('/api/auth/me');
    return data?.user || null;
  } catch (err) {
    if (err.status === 401) {
      clearToken();
      return null;
    }
    throw err;
  }
}

export function logout() {
  clearToken();
}

export async function getPos() {
  return request('/api/pos');
}

export async function getDecisions() {
  return request('/api/pos/decisions');
}

export async function createPo(payload) {
  return request('/api/pos', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function uploadPo(file) {
  const formData = new FormData();
  formData.append('file', file);
  return request('/api/pos/upload', {
    method: 'POST',
    body: formData,
  });
}

export async function getPo(id) {
  return request(`/api/pos/${id}`);
}

export async function updatePo(id, payload) {
  return request(`/api/pos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function submitPo(id) {
  return request(`/api/pos/${id}/submit`, {
    method: 'POST',
  });
}

export async function approvePo(id, remark = '') {
  return request(`/api/pos/${id}/approve`, {
    method: 'POST',
    body: JSON.stringify({ remark }),
  });
}

export async function rejectPo(id, reason) {
  return request(`/api/pos/${id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export function parseMoneyToPaiseClient(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) : null;
  }
  const str = String(value)
    .trim()
    .replace(/^(?:₹|rs\.?|inr)\s*/i, '')
    .replace(/₹/g, '')
    .replace(/,/g, '')
    .trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(str)) return null;
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, decPart = ''] = unsigned.split('.');
  const padded = (decPart + '000').slice(0, 3);
  const twoDec = Number(padded.slice(0, 2));
  const roundDigit = Number(padded[2]);
  let paise = Number(intPart) * 100 + twoDec + (roundDigit >= 5 ? 1 : 0);
  if (negative) paise = -paise;
  return Number.isSafeInteger(paise) ? paise : null;
}

export function validatePoClient(input = {}) {
  const errors = {};
  const warnings = [];
  const lineItemErrors = {};

  const poNumber = typeof input.po_number === 'string' ? input.po_number.trim() : '';
  if (!poNumber) errors.po_number = 'PO number is required';

  const poDate = typeof input.po_date === 'string' ? input.po_date.trim() : '';
  if (!poDate) errors.po_date = 'Valid PO date is required';

  const vendorName = typeof input.vendor_name === 'string' ? input.vendor_name.trim() : '';
  if (!vendorName) errors.vendor_name = 'Vendor name is required';

  const docTotalPaise = parseMoneyToPaiseClient(input.document_total);
  if (docTotalPaise === null || docTotalPaise <= 0) {
    errors.document_total = 'PO total must be a positive amount';
  }

  const items = Array.isArray(input.line_items) ? input.line_items : [];
  let sumPaise = 0;
  let allLinesValid = true;

  items.forEach((item, i) => {
    const rowErr = {};
    const qty = Number(String(item.quantity ?? '').replace(/,/g, '').trim());
    if (!Number.isFinite(qty) || qty <= 0) rowErr.quantity = 'Quantity must be positive';

    const unitPaise = parseMoneyToPaiseClient(item.unit_price);
    if (unitPaise === null || unitPaise <= 0) rowErr.unit_price = 'Unit price must be positive';

    const linePaise = parseMoneyToPaiseClient(item.line_total);
    if (linePaise === null || linePaise <= 0) {
      rowErr.line_total = 'Line total must be positive';
      allLinesValid = false;
    } else {
      sumPaise += linePaise;
    }

    if (Number.isFinite(qty) && qty > 0 && unitPaise > 0 && linePaise > 0) {
      const expected = Math.round(qty * unitPaise);
      if (Math.abs(expected - linePaise) > 100) {
        rowErr.line_total = 'Line total does not match qty × unit price (within ₹1)';
      }
    }

    if (Object.keys(rowErr).length > 0) {
      lineItemErrors[i] = rowErr;
    }
  });

  if (Object.keys(lineItemErrors).length > 0) {
    errors.line_items = lineItemErrors;
  }

  if (items.length === 0) {
    warnings.push('Line items not checked');
  } else if (allLinesValid && docTotalPaise > 0 && Math.abs(sumPaise - docTotalPaise) > 100) {
    errors.document_total = `PO total does not match sum of line items (₹${(sumPaise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })})`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    warnings,
  };
}

export function formatDateDDMMYYYY(value) {
  if (!value) return '—';
  const str = String(value);
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(
    2,
    '0'
  )}-${d.getFullYear()}`;
}

export function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${formatDateDDMMYYYY(d.toISOString())} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export function formatINR(value) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
