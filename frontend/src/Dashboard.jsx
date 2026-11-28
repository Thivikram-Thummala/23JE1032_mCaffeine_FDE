import { useEffect, useState } from 'react';
import { createPo, getDecisions, getPos, validatePoClient } from './api';

const STATUS_TABS = ['All', 'DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'];

function formatDateDDMMYYYY(value) {
  if (!value) return '—';
  const str = String(value);
  const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${formatDateDDMMYYYY(d.toISOString())} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

function formatINR(value) {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return `₹${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function emptyLineItem() {
  return { sku: '', description: '', quantity: '', unit_price: '', line_total: '' };
}

export default function Dashboard({ user, view, onSelectPo }) {
  const [pos, setPos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [uploadNotice, setUploadNotice] = useState('');

  // Manual Create PO Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [documentTotal, setDocumentTotal] = useState('');
  const [lineItems, setLineItems] = useState([]);
  const [createError, setCreateError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [creating, setCreating] = useState(false);

  const isCreator = Array.isArray(user?.roles) && user.roles.includes('CREATOR');

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError('');
      setPos([]);
      try {
        const data = view === 'decided' ? await getDecisions() : await getPos();
        if (!cancelled) {
          setPos(Array.isArray(data?.pos) ? data.pos : []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || 'Failed to load purchase orders.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [view]);

  function openCreateModal() {
    setPoNumber('');
    setPoDate('');
    setVendorName('');
    setDocumentTotal('');
    setLineItems([]);
    setCreateError('');
    setFieldErrors({});
    setShowCreateModal(true);
  }

  function clearFieldError(field) {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleLineItemChange(index, field, value) {
    setLineItems((prev) =>
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    );
    setFieldErrors((prev) => {
      if (!prev.line_items?.[index]?.[field]) return prev;
      const nextItems = { ...prev.line_items };
      const rowErr = { ...nextItems[index] };
      delete rowErr[field];
      if (Object.keys(rowErr).length === 0) {
        delete nextItems[index];
      } else {
        nextItems[index] = rowErr;
      }
      return { ...prev, line_items: nextItems };
    });
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    setCreateError('');
    setFieldErrors({});

    const cleanedItems = lineItems.filter(
      (item) =>
        item.sku.trim() ||
        item.description.trim() ||
        item.quantity !== '' ||
        item.unit_price !== '' ||
        item.line_total !== ''
    );

    const payload = {
      po_number: poNumber.trim(),
      po_date: poDate,
      vendor_name: vendorName.trim(),
      document_total: documentTotal,
      extraction_method: 'manual',
      line_items: cleanedItems,
    };

    const clientCheck = validatePoClient(payload);
    if (!clientCheck.valid) {
      setFieldErrors(clientCheck.errors);
      setCreateError('Please fix the highlighted fields before saving.');
      return;
    }

    setCreating(true);
    try {
      const data = await createPo(payload);
      setPos((prev) => [data.po, ...prev]);
      setShowCreateModal(false);
    } catch (err) {
      setCreateError(err.message || 'Could not save Purchase Order.');
      if (err.data?.validation?.errors) {
        setFieldErrors(err.data.validation.errors);
      }
    } finally {
      setCreating(false);
    }
  }

  const filteredPos =
    view === 'decided' || statusFilter === 'All'
      ? pos
      : pos.filter((p) => p.status === statusFilter);

  return (
    <div className="card">
      <div className="dashboard-header">
        <div>
          <h2 className="page-title">
            {view === 'decided' ? 'Past Decisions' : 'Purchase Orders'}
          </h2>
          <p className="muted-text" style={{ margin: '4px 0 0' }}>
            {view === 'decided'
              ? 'Purchase orders you have approved or rejected.'
              : 'Review, submit, or decide purchase orders based on your role.'}
          </p>
        </div>

        {view === 'dashboard' && isCreator && (
          <div className="header-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setUploadNotice(
                  'PDF auto-extraction upload will be enabled in Part 1. Use "+ New PO" for manual entry now.'
                )
              }
            >
              Upload PO
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreateModal}>
              + New PO
            </button>
          </div>
        )}
      </div>

      {uploadNotice && (
        <div className="alert-info" role="status">
          <span>{uploadNotice}</span>
          <button
            type="button"
            className="alert-close"
            onClick={() => setUploadNotice('')}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {view === 'dashboard' && (
        <div className="filter-tabs" role="tablist">
          {STATUS_TABS.map((status) => {
            const count =
              status === 'All'
                ? pos.length
                : pos.filter((p) => p.status === status).length;
            return (
              <button
                key={status}
                type="button"
                className={`filter-tab ${statusFilter === status ? 'active' : ''}`}
                onClick={() => setStatusFilter(status)}
              >
                {status} <span className="tab-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <p className="muted-text">Loading purchase orders...</p>
      ) : filteredPos.length === 0 ? (
        <p className="muted-text">
          {view === 'decided'
            ? 'You have not approved or rejected any purchase orders yet.'
            : 'No purchase orders found for this filter.'}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="po-table">
            <thead>
              {view === 'decided' ? (
                <tr>
                  <th>PO Number</th>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Created By</th>
                  <th>Decided At</th>
                  <th>Rejection Reason</th>
                  <th>Actions</th>
                </tr>
              ) : (
                <tr>
                  <th>PO Number</th>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th>Total</th>
                  <th>Status</th>
                  <th>Created By</th>
                  <th>Actions</th>
                </tr>
              )}
            </thead>
            <tbody>
              {filteredPos.map((po) => (
                <tr key={po.id}>
                  <td className="mono">{po.po_number || `(Draft #${po.id})`}</td>
                  <td>{formatDateDDMMYYYY(po.po_date)}</td>
                  <td>{po.vendor_name || '—'}</td>
                  <td>{formatINR(po.document_total)}</td>
                  <td>
                    <span className={`status-badge status-${po.status.toLowerCase()}`}>
                      {po.status}
                    </span>
                  </td>
                  {view === 'decided' ? (
                    <>
                      <td>{po.creator_username || '—'}</td>
                      <td>{formatDateTime(po.decided_at)}</td>
                      <td>{po.status === 'REJECTED' ? po.rejection_reason || '—' : '—'}</td>
                    </>
                  ) : (
                    <td>{po.creator_username || '—'}</td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onSelectPo(po.id)}
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreateModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <h3>Create Manual Purchase Order</h3>
              <button
                type="button"
                className="alert-close"
                onClick={() => setShowCreateModal(false)}
                aria-label="Close modal"
              >
                ×
              </button>
            </div>

            {createError && (
              <div className="alert-error" role="alert">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit}>
              <div className="modal-grid">
                <div className="form-group">
                  <label htmlFor="new-po-number">PO Number</label>
                  <input
                    id="new-po-number"
                    type="text"
                    className={`form-control ${fieldErrors.po_number ? 'input-error' : ''}`}
                    value={poNumber}
                    onChange={(e) => {
                      setPoNumber(e.target.value);
                      clearFieldError('po_number');
                    }}
                    placeholder="e.g. PO-2026-010"
                  />
                  {fieldErrors.po_number && (
                    <div className="field-error">{fieldErrors.po_number}</div>
                  )}
                </div>
                <div className="form-group">
                  <label htmlFor="new-po-date">PO Date</label>
                  <input
                    id="new-po-date"
                    type="date"
                    className={`form-control ${fieldErrors.po_date ? 'input-error' : ''}`}
                    value={poDate}
                    onChange={(e) => {
                      setPoDate(e.target.value);
                      clearFieldError('po_date');
                    }}
                  />
                  {fieldErrors.po_date && (
                    <div className="field-error">{fieldErrors.po_date}</div>
                  )}
                </div>
                <div className="form-group">
                  <label htmlFor="new-vendor-name">Vendor Name</label>
                  <input
                    id="new-vendor-name"
                    type="text"
                    className={`form-control ${fieldErrors.vendor_name ? 'input-error' : ''}`}
                    value={vendorName}
                    onChange={(e) => {
                      setVendorName(e.target.value);
                      clearFieldError('vendor_name');
                    }}
                    placeholder="e.g. ABC Industries"
                  />
                  {fieldErrors.vendor_name && (
                    <div className="field-error">{fieldErrors.vendor_name}</div>
                  )}
                </div>
                <div className="form-group">
                  <label htmlFor="new-doc-total">PO Total (₹)</label>
                  <input
                    id="new-doc-total"
                    type="text"
                    className={`form-control ${fieldErrors.document_total ? 'input-error' : ''}`}
                    value={documentTotal}
                    onChange={(e) => {
                      setDocumentTotal(e.target.value);
                      clearFieldError('document_total');
                    }}
                    placeholder="e.g. 124500.00"
                  />
                  {fieldErrors.document_total && (
                    <div className="field-error">{fieldErrors.document_total}</div>
                  )}
                </div>
              </div>

              <div className="line-items-header">
                <strong>Line Items (Optional)</strong>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setLineItems((prev) => [...prev, emptyLineItem()])}
                >
                  + Add Row
                </button>
              </div>

              {lineItems.length > 0 && (
                <div className="table-wrap" style={{ marginBottom: 16 }}>
                  <table className="po-table compact-table">
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Description</th>
                        <th>Qty</th>
                        <th>Unit Price</th>
                        <th>Line Total</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {lineItems.map((item, idx) => (
                        <tr key={idx}>
                          <td>
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              value={item.sku}
                              onChange={(e) => handleLineItemChange(idx, 'sku', e.target.value)}
                              placeholder="MC-001"
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="form-control form-control-sm"
                              value={item.description}
                              onChange={(e) =>
                                handleLineItemChange(idx, 'description', e.target.value)
                              }
                              placeholder="Item description"
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className={`form-control form-control-sm ${fieldErrors.line_items?.[idx]?.quantity ? 'input-error' : ''
                                }`}
                              value={item.quantity}
                              onChange={(e) =>
                                handleLineItemChange(idx, 'quantity', e.target.value)
                              }
                              placeholder="500"
                            />
                            {fieldErrors.line_items?.[idx]?.quantity && (
                              <div className="field-error">
                                {fieldErrors.line_items[idx].quantity}
                              </div>
                            )}
                          </td>
                          <td>
                            <input
                              type="text"
                              className={`form-control form-control-sm ${fieldErrors.line_items?.[idx]?.unit_price ? 'input-error' : ''
                                }`}
                              value={item.unit_price}
                              onChange={(e) =>
                                handleLineItemChange(idx, 'unit_price', e.target.value)
                              }
                              placeholder="120.00"
                            />
                            {fieldErrors.line_items?.[idx]?.unit_price && (
                              <div className="field-error">
                                {fieldErrors.line_items[idx].unit_price}
                              </div>
                            )}
                          </td>
                          <td>
                            <input
                              type="text"
                              className={`form-control form-control-sm ${fieldErrors.line_items?.[idx]?.line_total ? 'input-error' : ''
                                }`}
                              value={item.line_total}
                              onChange={(e) =>
                                handleLineItemChange(idx, 'line_total', e.target.value)
                              }
                              placeholder="60000.00"
                            />
                            {fieldErrors.line_items?.[idx]?.line_total && (
                              <div className="field-error">
                                {fieldErrors.line_items[idx].line_total}
                              </div>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                setLineItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowCreateModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? 'Saving Draft...' : 'Save Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
