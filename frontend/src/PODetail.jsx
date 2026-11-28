import { useEffect, useState } from 'react';
import {
  approvePo,
  getPo,
  rejectPo,
  submitPo,
  updatePo,
  validatePoClient,
} from './api';

function formatDateDDMMYYYY(value) {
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

function toIsoInputDate(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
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

function getTransitionLabel(action) {
  switch (action) {
    case 'SUBMIT':
      return 'DRAFT → SUBMITTED';
    case 'RESUBMIT':
      return 'REJECTED → SUBMITTED';
    case 'APPROVE':
      return 'SUBMITTED → APPROVED';
    case 'REJECT':
      return 'SUBMITTED → REJECTED';
    default:
      return action;
  }
}

export default function PODetail({ poId, user, backLabel, onBack }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Edit mode state (Creator only on DRAFT/REJECTED)
  const [editing, setEditing] = useState(false);
  const [poNumber, setPoNumber] = useState('');
  const [poDate, setPoDate] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [documentTotal, setDocumentTotal] = useState('');
  const [lineItems, setLineItems] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [editError, setEditError] = useState('');

  // Reject reason state (Approver only on SUBMITTED)
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  async function loadPo() {
    setLoading(true);
    setError('');
    try {
      const res = await getPo(poId);
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to load Purchase Order.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPo();
  }, [poId]);

  function startEdit() {
    if (!data) return;
    const { po, line_items } = data;
    setPoNumber(po.po_number || '');
    setPoDate(toIsoInputDate(po.po_date));
    setVendorName(po.vendor_name || '');
    setDocumentTotal(po.document_total ?? '');
    setLineItems(
      (line_items || []).map((item) => ({
        sku: item.sku || '',
        description: item.description || '',
        quantity: item.quantity ?? '',
        unit_price: item.unit_price ?? '',
        line_total: item.line_total ?? '',
      }))
    );
    setFieldErrors({});
    setEditError('');
    setEditing(true);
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

  async function handleSaveEdit(e) {
    e.preventDefault();
    setEditError('');
    setFieldErrors({});

    const cleanedItems = lineItems.filter(
      (item) =>
        String(item.sku).trim() ||
        String(item.description).trim() ||
        item.quantity !== '' ||
        item.unit_price !== '' ||
        item.line_total !== ''
    );

    const payload = {
      po_number: poNumber.trim(),
      po_date: poDate,
      vendor_name: vendorName.trim(),
      document_total: documentTotal,
      line_items: cleanedItems,
    };

    const clientCheck = validatePoClient(payload);
    if (!clientCheck.valid) {
      setFieldErrors(clientCheck.errors);
      setEditError('Please fix the highlighted fields before saving.');
      return;
    }

    setActionBusy(true);
    try {
      const updated = await updatePo(poId, payload);
      setData(updated);
      setEditing(false);
    } catch (err) {
      setEditError(err.message || 'Failed to save changes.');
      if (err.data?.validation?.errors) {
        setFieldErrors(err.data.validation.errors);
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleSubmitPo() {
    setError('');
    setActionBusy(true);
    try {
      const updated = await submitPo(poId);
      setData(updated);
    } catch (err) {
      setError(err.message || 'Could not submit Purchase Order.');
      if (err.data?.validation) {
        setData((prev) => (prev ? { ...prev, validation: err.data.validation } : prev));
      }
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApprove() {
    setError('');
    setActionBusy(true);
    try {
      const updated = await approvePo(poId);
      setData(updated);
    } catch (err) {
      setError(err.message || 'Failed to approve Purchase Order.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRejectSubmit(e) {
    e.preventDefault();
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('Rejection reason is required.');
      return;
    }

    setRejectError('');
    setError('');
    setActionBusy(true);
    try {
      const updated = await rejectPo(poId, trimmed);
      setData(updated);
      setShowRejectBox(false);
      setRejectReason('');
    } catch (err) {
      setRejectError(err.message || 'Failed to reject Purchase Order.');
    } finally {
      setActionBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="card">
        <p className="muted-text">Loading Purchase Order...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="card">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
          ← Back to {backLabel}
        </button>
        <div className="alert-error" style={{ marginTop: 16 }}>
          {error || 'Purchase Order not found.'}
        </div>
      </div>
    );
  }

  const { po, line_items = [], actions = [], pdf_url, validation } = data;
  const serverErrors = validation?.errors || {};
  const warnings = validation?.warnings || [];

  const isOwner = po.created_by === user.id;
  const isApprover = Array.isArray(user.roles) && user.roles.includes('APPROVER');
  const canCreatorEdit = isOwner && (po.status === 'DRAFT' || po.status === 'REJECTED');
  const canApproverView = isApprover && po.status === 'SUBMITTED';

  return (
    <div className="card">
      <div className="dashboard-header">
        <div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ marginBottom: 12 }}
            onClick={onBack}
          >
            ← Back to {backLabel}
          </button>
          <div className="detail-title-row">
            <h2 className="page-title">{po.po_number || `Draft #${po.id}`}</h2>
            <span className={`status-badge status-${po.status.toLowerCase()}`}>
              {po.status}
            </span>
            <span className="method-badge">{po.extraction_method}</span>
          </div>
          <p className="muted-text" style={{ margin: '4px 0 0' }}>
            Created by <strong>{po.creator_username}</strong>
          </p>
        </div>

        <div className="header-actions">
          {pdf_url && (
            <a
              href={pdf_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary"
            >
              Open Original PDF
            </a>
          )}

          {!editing && canCreatorEdit && (
            <>
              <button type="button" className="btn btn-secondary" onClick={startEdit}>
                Edit
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={actionBusy || !validation?.valid}
                onClick={handleSubmitPo}
                title={!validation?.valid ? 'Fix highlighted errors before submitting' : ''}
              >
                {actionBusy
                  ? 'Submitting...'
                  : po.status === 'REJECTED'
                  ? 'Resubmit'
                  : 'Submit'}
              </button>
            </>
          )}

          {!editing && canApproverView && !isOwner && (
            <>
              <button
                type="button"
                className="btn btn-approve"
                disabled={actionBusy}
                onClick={handleApprove}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn-reject"
                disabled={actionBusy}
                onClick={() => {
                  setShowRejectBox((prev) => !prev);
                  setRejectError('');
                }}
              >
                Reject
              </button>
            </>
          )}
        </div>
      </div>

      {canApproverView && isOwner && (
        <div className="alert-info">Self-approval is disabled for your own Purchase Order.</div>
      )}

      {po.status === 'REJECTED' && po.rejection_reason && (
        <div className="alert-error" role="alert">
          <strong>Rejection Reason:</strong> {po.rejection_reason}
        </div>
      )}

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="alert-warning">{warnings.join(' • ')}</div>
      )}

      {showRejectBox && canApproverView && !isOwner && (
        <form onSubmit={handleRejectSubmit} className="reject-box">
          <label htmlFor="reject-reason">
            <strong>Rejection Reason (required)</strong>
          </label>
          <textarea
            id="reject-reason"
            rows={3}
            className={`form-control ${rejectError ? 'input-error' : ''}`}
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              if (rejectError) setRejectError('');
            }}
            placeholder="Explain why this PO is being rejected..."
          />
          {rejectError && <div className="field-error">{rejectError}</div>}
          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowRejectBox(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-reject btn-sm" disabled={actionBusy}>
              {actionBusy ? 'Rejecting...' : 'Confirm Reject'}
            </button>
          </div>
        </form>
      )}

      {editing ? (
        <form onSubmit={handleSaveEdit} className="edit-section">
          <h3>Edit Draft</h3>
          {editError && (
            <div className="alert-error" role="alert">
              {editError}
            </div>
          )}

          <div className="modal-grid">
            <div className="form-group">
              <label htmlFor="edit-po-number">PO Number</label>
              <input
                id="edit-po-number"
                type="text"
                className={`form-control ${fieldErrors.po_number ? 'input-error' : ''}`}
                value={poNumber}
                onChange={(e) => {
                  setPoNumber(e.target.value);
                  clearFieldError('po_number');
                }}
              />
              {fieldErrors.po_number && (
                <div className="field-error">{fieldErrors.po_number}</div>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="edit-po-date">PO Date</label>
              <input
                id="edit-po-date"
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
              <label htmlFor="edit-vendor">Vendor Name</label>
              <input
                id="edit-vendor"
                type="text"
                className={`form-control ${fieldErrors.vendor_name ? 'input-error' : ''}`}
                value={vendorName}
                onChange={(e) => {
                  setVendorName(e.target.value);
                  clearFieldError('vendor_name');
                }}
              />
              {fieldErrors.vendor_name && (
                <div className="field-error">{fieldErrors.vendor_name}</div>
              )}
            </div>
            <div className="form-group">
              <label htmlFor="edit-total">PO Total (₹)</label>
              <input
                id="edit-total"
                type="text"
                className={`form-control ${fieldErrors.document_total ? 'input-error' : ''}`}
                value={documentTotal}
                onChange={(e) => {
                  setDocumentTotal(e.target.value);
                  clearFieldError('document_total');
                }}
              />
              {fieldErrors.document_total && (
                <div className="field-error">{fieldErrors.document_total}</div>
              )}
            </div>
          </div>

          <div className="line-items-header">
            <strong>Line Items</strong>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                setLineItems((prev) => [
                  ...prev,
                  { sku: '', description: '', quantity: '', unit_price: '', line_total: '' },
                ])
              }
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
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          className={`form-control form-control-sm ${
                            fieldErrors.line_items?.[idx]?.quantity ? 'input-error' : ''
                          }`}
                          value={item.quantity}
                          onChange={(e) =>
                            handleLineItemChange(idx, 'quantity', e.target.value)
                          }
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
                          className={`form-control form-control-sm ${
                            fieldErrors.line_items?.[idx]?.unit_price ? 'input-error' : ''
                          }`}
                          value={item.unit_price}
                          onChange={(e) =>
                            handleLineItemChange(idx, 'unit_price', e.target.value)
                          }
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
                          className={`form-control form-control-sm ${
                            fieldErrors.line_items?.[idx]?.line_total ? 'input-error' : ''
                          }`}
                          value={item.line_total}
                          onChange={(e) =>
                            handleLineItemChange(idx, 'line_total', e.target.value)
                          }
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
              onClick={() => setEditing(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={actionBusy}>
              {actionBusy ? 'Saving Draft...' : 'Save Draft'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="detail-grid">
            <div className={`detail-field ${serverErrors.po_number ? 'detail-field-error' : ''}`}>
              <span className="detail-label">PO Number</span>
              <span className="mono">{po.po_number || '—'}</span>
              {serverErrors.po_number && (
                <div className="field-error">{serverErrors.po_number}</div>
              )}
            </div>
            <div className={`detail-field ${serverErrors.po_date ? 'detail-field-error' : ''}`}>
              <span className="detail-label">PO Date</span>
              <span>{formatDateDDMMYYYY(po.po_date)}</span>
              {serverErrors.po_date && (
                <div className="field-error">{serverErrors.po_date}</div>
              )}
            </div>
            <div
              className={`detail-field ${serverErrors.vendor_name ? 'detail-field-error' : ''}`}
            >
              <span className="detail-label">Vendor</span>
              <span>{po.vendor_name || '—'}</span>
              {serverErrors.vendor_name && (
                <div className="field-error">{serverErrors.vendor_name}</div>
              )}
            </div>
            <div
              className={`detail-field ${
                serverErrors.document_total ? 'detail-field-error' : ''
              }`}
            >
              <span className="detail-label">Document Total</span>
              <span>{formatINR(po.document_total)}</span>
              {po.calculated_total !== null && (
                <span className="muted-text" style={{ fontSize: '0.8rem' }}>
                  Calculated: {formatINR(po.calculated_total)} (
                  {po.totals_match ? 'Match' : 'Mismatch'})
                </span>
              )}
              {serverErrors.document_total && (
                <div className="field-error">{serverErrors.document_total}</div>
              )}
            </div>
          </div>

          <h3 className="section-heading">Line Items</h3>
          {line_items.length === 0 ? (
            <p className="muted-text">No line items recorded.</p>
          ) : (
            <div className="table-wrap">
              <table className="po-table">
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Description</th>
                    <th>Qty</th>
                    <th>Unit Price</th>
                    <th>Line Total</th>
                  </tr>
                </thead>
                <tbody>
                  {line_items.map((item, idx) => {
                    const rowErr = serverErrors.line_items?.[idx] || {};
                    return (
                      <tr key={item.id || idx}>
                        <td className="mono">{item.sku || '—'}</td>
                        <td>{item.description || '—'}</td>
                        <td className={rowErr.quantity ? 'cell-error' : ''}>
                          {item.quantity ?? '—'}
                          {rowErr.quantity && (
                            <div className="field-error">{rowErr.quantity}</div>
                          )}
                        </td>
                        <td className={rowErr.unit_price ? 'cell-error' : ''}>
                          {formatINR(item.unit_price)}
                          {rowErr.unit_price && (
                            <div className="field-error">{rowErr.unit_price}</div>
                          )}
                        </td>
                        <td className={rowErr.line_total ? 'cell-error' : ''}>
                          {formatINR(item.line_total)}
                          {rowErr.line_total && (
                            <div className="field-error">{rowErr.line_total}</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <h3 className="section-heading">PO Action History</h3>
      {actions.length === 0 ? (
        <p className="muted-text">No workflow actions recorded yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="po-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>User (Action By)</th>
                <th>Action</th>
                <th>Transition</th>
                <th>Remark</th>
              </tr>
            </thead>
            <tbody>
              {actions.map((act) => (
                <tr key={act.id}>
                  <td>{formatDateTime(act.created_at)}</td>
                  <td>{act.actor_username}</td>
                  <td>
                    <span className="method-badge">{act.action}</span>
                  </td>
                  <td className="mono" style={{ fontSize: '0.82rem' }}>
                    {getTransitionLabel(act.action)}
                  </td>
                  <td>{act.remark || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
