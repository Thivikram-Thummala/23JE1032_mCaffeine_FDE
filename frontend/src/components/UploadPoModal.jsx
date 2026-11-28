import { useState } from 'react';
import { uploadPo } from '../api';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

export default function UploadPoModal({ onClose, onUploaded }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);

  function handleFileChange(e) {
    setError('');
    const selected = e.target.files?.[0] || null;
    if (!selected) {
      setFile(null);
      return;
    }

    const isPdf =
      selected.type === 'application/pdf' ||
      selected.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setFile(null);
      setError('Only PDF files are supported.');
      return;
    }

    if (selected.size > MAX_FILE_BYTES) {
      setFile(null);
      setError('PDF file must be 5 MB or less.');
      return;
    }

    setFile(selected);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!file) {
      setError('Please select a PDF file to upload.');
      return;
    }

    setError('');
    setUploading(true);
    try {
      const data = await uploadPo(file);
      onUploaded(data);
    } catch (err) {
      setError(err.message || 'Failed to upload PDF.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card" style={{ maxWidth: 480 }}>
        <div className="modal-header">
          <h3>Upload Purchase Order PDF</h3>
          <button
            type="button"
            className="alert-close"
            onClick={onClose}
            aria-label="Close modal"
          >
            ×
          </button>
        </div>

        <p className="muted-text" style={{ marginTop: 0 }}>
          Upload a digital PDF (max 5 MB). Fields and line items will be extracted
          automatically for review, or you can enter them manually if the PDF is scanned.
        </p>

        {error && (
          <div className="alert-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="po-pdf-file">PO PDF File</label>
            <input
              id="po-pdf-file"
              type="file"
              accept="application/pdf,.pdf"
              className="form-control"
              onChange={handleFileChange}
            />
            {file && (
              <div className="muted-text" style={{ fontSize: '0.82rem', marginTop: 6 }}>
                Selected: <strong>{file.name}</strong> ({(file.size / 1024).toFixed(1)} KB)
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={uploading || !file}>
              {uploading ? 'Uploading & Parsing...' : 'Upload & Extract'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
