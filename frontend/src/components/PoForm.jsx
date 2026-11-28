export function emptyLineItem() {
  return { sku: '', description: '', quantity: '', unit_price: '', line_total: '' };
}

export default function PoForm({
  idPrefix = 'po',
  poNumber,
  setPoNumber,
  poDate,
  setPoDate,
  vendorName,
  setVendorName,
  documentTotal,
  setDocumentTotal,
  lineItems,
  setLineItems,
  fieldErrors,
  clearFieldError,
  onLineItemChange,
  submitLabel = 'Save Draft',
  submittingLabel = 'Saving Draft...',
  submitting = false,
  formError = '',
  onSubmit,
  onCancel,
}) {
  return (
    <form onSubmit={onSubmit}>
      {formError && (
        <div className="alert-error" role="alert">
          {formError}
        </div>
      )}

      <div className="modal-grid">
        <div className="form-group">
          <label htmlFor={`${idPrefix}-po-number`}>PO Number</label>
          <input
            id={`${idPrefix}-po-number`}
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
          <label htmlFor={`${idPrefix}-po-date`}>PO Date</label>
          <input
            id={`${idPrefix}-po-date`}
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
          <label htmlFor={`${idPrefix}-vendor-name`}>Vendor Name</label>
          <input
            id={`${idPrefix}-vendor-name`}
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
          <label htmlFor={`${idPrefix}-doc-total`}>PO Total (₹)</label>
          <input
            id={`${idPrefix}-doc-total`}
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
        <strong>Line Items</strong>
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
                      onChange={(e) => onLineItemChange(idx, 'sku', e.target.value)}
                      placeholder="MC-001"
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      value={item.description}
                      onChange={(e) => onLineItemChange(idx, 'description', e.target.value)}
                      placeholder="Item description"
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      className={`form-control form-control-sm ${
                        fieldErrors.line_items?.[idx]?.quantity ? 'input-error' : ''
                      }`}
                      value={item.quantity}
                      onChange={(e) => onLineItemChange(idx, 'quantity', e.target.value)}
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
                      className={`form-control form-control-sm ${
                        fieldErrors.line_items?.[idx]?.unit_price ? 'input-error' : ''
                      }`}
                      value={item.unit_price}
                      onChange={(e) => onLineItemChange(idx, 'unit_price', e.target.value)}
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
                      className={`form-control form-control-sm ${
                        fieldErrors.line_items?.[idx]?.line_total ? 'input-error' : ''
                      }`}
                      value={item.line_total}
                      onChange={(e) => onLineItemChange(idx, 'line_total', e.target.value)}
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
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? submittingLabel : submitLabel}
        </button>
      </div>
    </form>
  );
}
