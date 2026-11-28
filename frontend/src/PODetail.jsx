import { useEffect, useState } from 'react';
import {
  approvePo,
  formatDateDDMMYYYY,
  formatDateTime,
  formatINR,
  getPo,
  rejectPo,
  submitPo,
  updatePo,
} from './api';
import PoForm from './components/PoForm';

function toIsoInputDate(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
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

export default function PODetail({ poId, user, autoEdit = false, backLabel, onBack }) {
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

  function populateEditFields(res) {
    const { po, line_items, validation } = res;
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
    setFieldErrors(validation?.errors || {});
    setEditError('');
  }

  async function loadPo() {
    setLoading(true);
    setError('');
    try {
      const res = await getPo(poId);
      setData(res);
      const isOwner = res.po.created_by === user.id;
      const isEditable = res.po.status === 'DRAFT' || res.po.status === 'REJECTED';
      if (autoEdit && isOwner && isEditable) {
        populateEditFields(res);
        setEditing(true);
      }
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
    populateEditFields(data);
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

    setActionBusy(true);
    try {
      const updated = await updatePo(poId, payload);
      setData(updated);
      setFieldErrors(updated.validation?.errors || {});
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

      {po.extraction_method === 'manual_unreadable' && !po.po_number && (
        <div className="alert-warning" role="status">
          This PDF can&apos;t be read automatically (scanned or garbled text layer). Open the
          original PDF above and click <strong>Edit</strong> to enter the PO details manually.
        </div>
      )}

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
        <div className="edit-section">
          <h3>Edit Draft</h3>
          <PoForm
            idPrefix="edit"
            poNumber={poNumber}
            setPoNumber={setPoNumber}
            poDate={poDate}
            setPoDate={setPoDate}
            vendorName={vendorName}
            setVendorName={setVendorName}
            documentTotal={documentTotal}
            setDocumentTotal={setDocumentTotal}
            lineItems={lineItems}
            setLineItems={setLineItems}
            fieldErrors={fieldErrors}
            clearFieldError={clearFieldError}
            onLineItemChange={handleLineItemChange}
            submitLabel="Save Draft"
            submittingLabel="Saving Draft..."
            submitting={actionBusy}
            formError={editError}
            onSubmit={handleSaveEdit}
            onCancel={() => setEditing(false)}
          />
        </div>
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
