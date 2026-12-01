import React, { useState, useEffect, useCallback } from 'react';
import { RotateCcw, Edit3, AlertTriangle, History, Search, ShieldCheck, Clock, User } from 'lucide-react';
import {
  type TransactionAdjustmentRecord,
  fetchTransactionAdjustments,
  recordTransactionAdjustment,
  toDateTimeLocalValue
} from '../utils/transactionAdjustments';
import { formatDateTime } from '../utils/receiptUtils';

export interface EditableTransaction {
  id: number;
  receipt_number: string;
  student_id: number;
  student_name: string;
  student_id_code: string;
  product_id: number;
  product_name: string;
  term_id: number;
  term_name?: string;
  academic_year?: string;
  amount: number;
  paid_by: string;
  narration: string;
  student_class_snapshot: string;
  guardian_phone_snapshot: string;
  status: string;
  void_reason: string | null;
  voided_by_username?: string | null;
  voided_at?: string | null;
  created_at: string;
  username: string;
}

interface StudentOption {
  id: number;
  student_id: string;
  full_name: string;
  grade_class: string;
  guardian_phone: string;
  is_active: boolean;
}

interface ProductOption {
  id: number;
  name: string;
  is_active: boolean;
}

interface TermOption {
  id: number;
  academic_year: string;
  term_name: string;
  is_active: boolean;
}

interface DevTransactionModalProps {
  isOpen: boolean;
  mode: 'unvoid' | 'edit' | 'history';
  transaction: EditableTransaction | null;
  currentUser: { id: number; username: string; role: string };
  onClose: () => void;
  onCompleted: (title: string, message: string) => void;
}

export const DevTransactionModal: React.FC<DevTransactionModalProps> = ({
  isOpen,
  mode,
  transaction,
  currentUser,
  onClose,
  onCompleted
}) => {
  const [activeMode, setActiveMode] = useState<'unvoid' | 'edit' | 'history'>(mode);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Correction fields
  const [selectedStudentId, setSelectedStudentId] = useState<number>(0);
  const [selectedStudentLabel, setSelectedStudentLabel] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentResults, setStudentResults] = useState<StudentOption[]>([]);
  const [showStudentDropdown, setShowStudentDropdown] = useState(false);

  const [productId, setProductId] = useState<number>(0);
  const [termId, setTermId] = useState<number>(0);
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [narration, setNarration] = useState('');
  const [classSnapshot, setClassSnapshot] = useState('');
  const [phoneSnapshot, setPhoneSnapshot] = useState('');
  const [createdAtInput, setCreatedAtInput] = useState('');

  // Dropdown options & adjustment history
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [terms, setTerms] = useState<TermOption[]>([]);
  const [adjustments, setAdjustments] = useState<TransactionAdjustmentRecord[]>([]);
  const [loadingAdjustments, setLoadingAdjustments] = useState(false);

  const loadMetadata = useCallback(async (txId: number) => {
    setLoadingAdjustments(true);
    try {
      const [prodRes, termRes, adjList] = await Promise.all([
        window.electronAPI.invoke('db-query', {
          query: 'SELECT id, name, is_active FROM products ORDER BY name ASC'
        }),
        window.electronAPI.invoke('db-query', {
          query: 'SELECT id, academic_year, term_name, is_active FROM academic_terms ORDER BY created_at DESC'
        }),
        fetchTransactionAdjustments(txId)
      ]);
      if (prodRes.success && prodRes.recordset) setProducts(prodRes.recordset);
      if (termRes.success && termRes.recordset) setTerms(termRes.recordset);
      setAdjustments(adjList);
    } catch (err) {
      console.error('Failed to load DEV modal metadata:', err);
    } finally {
      setLoadingAdjustments(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && transaction) {
      setActiveMode(mode);
      setReason('');
      setError(null);
      setSelectedStudentId(transaction.student_id);
      setSelectedStudentLabel(`${transaction.student_name} (${transaction.student_id_code})`);
      setStudentSearch('');
      setStudentResults([]);
      setShowStudentDropdown(false);
      setProductId(transaction.product_id);
      setTermId(transaction.term_id);
      setAmount(transaction.amount.toFixed(2));
      setPaidBy(transaction.paid_by);
      setNarration(transaction.narration || '');
      setClassSnapshot(transaction.student_class_snapshot);
      setPhoneSnapshot(transaction.guardian_phone_snapshot || '');
      setCreatedAtInput(toDateTimeLocalValue(transaction.created_at));
      loadMetadata(transaction.id);
    }
  }, [isOpen, mode, transaction, loadMetadata]);

  useEffect(() => {
    if (!showStudentDropdown || !studentSearch.trim()) {
      setStudentResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await window.electronAPI.invoke('db-query', {
          query: `
            SELECT TOP 15 id, student_id, full_name, grade_class, guardian_phone, is_active
            FROM students
            WHERE full_name LIKE @q OR student_id LIKE @q
            ORDER BY full_name ASC
          `,
          params: [{ name: 'q', value: `%${studentSearch.trim()}%` }]
        });
        if (res.success && res.recordset) {
          setStudentResults(res.recordset);
        }
      } catch (err) {
        console.error('Student search error:', err);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [studentSearch, showStudentDropdown]);

  if (!isOpen || !transaction || currentUser.role !== 'DEV') return null;

  const handleUnvoidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('A reason is required to undo a voided transaction.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await window.electronAPI.invoke('db-query', {
        query: `
          UPDATE transactions
          SET status = 'POSTED',
              void_reason = NULL,
              voided_by = NULL,
              voided_at = NULL
          WHERE id = @id AND status = 'VOIDED'
        `,
        params: [{ name: 'id', value: transaction.id }]
      });

      if (!res.success) {
        setError(res.error || 'Failed to restore voided transaction.');
        return;
      }

      await recordTransactionAdjustment({
        transactionId: transaction.id,
        receiptNumber: transaction.receipt_number,
        actionType: 'UNVOID',
        previousValues: {
          status: transaction.status,
          void_reason: transaction.void_reason,
          voided_by: transaction.voided_by_username || null,
          voided_at: transaction.voided_at || null
        },
        newValues: {
          status: 'POSTED',
          void_reason: null,
          voided_by: null,
          voided_at: null
        },
        reason: reason.trim(),
        userId: currentUser.id,
        auditAction: 'UNVOID_TRANSACTION',
        auditDetails: `DEV restored voided Receipt ${transaction.receipt_number} (${transaction.student_name}, Gh¢ ${transaction.amount.toFixed(2)}). Original void reason: "${transaction.void_reason || 'N/A'}". Undo reason: "${reason.trim()}"`
      });

      onCompleted(
        'Void Reversed',
        `Receipt ${transaction.receipt_number} has been restored to POSTED status.`
      );
    } catch (err: any) {
      setError(err.message || 'Unexpected error while undoing void.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Amount must be a positive number.');
      return;
    }
    if (!paidBy.trim()) {
      setError('Paid By cannot be empty.');
      return;
    }
    if (!createdAtInput) {
      setError('Payment Date & Time is required.');
      return;
    }
    if (!reason.trim()) {
      setError('A correction reason is required.');
      return;
    }

    const originalDateInput = toDateTimeLocalValue(transaction.created_at);
    const changes: string[] = [];
    const prevVals: Record<string, unknown> = {};
    const newVals: Record<string, unknown> = {};

    if (selectedStudentId !== transaction.student_id) {
      changes.push(`Student: "${transaction.student_name}" → "${selectedStudentLabel}"`);
      prevVals.student_id = transaction.student_id;
      prevVals.student_name = transaction.student_name;
      newVals.student_id = selectedStudentId;
      newVals.student_name = selectedStudentLabel;
    }
    if (productId !== transaction.product_id) {
      const nextProd = products.find((p) => p.id === productId)?.name || String(productId);
      changes.push(`Product: "${transaction.product_name}" → "${nextProd}"`);
      prevVals.product_id = transaction.product_id;
      prevVals.product_name = transaction.product_name;
      newVals.product_id = productId;
      newVals.product_name = nextProd;
    }
    if (termId !== transaction.term_id) {
      const nextTerm = terms.find((t) => t.id === termId);
      const nextTermLabel = nextTerm ? `${nextTerm.term_name} (${nextTerm.academic_year})` : String(termId);
      changes.push(`Term: "${transaction.term_name} (${transaction.academic_year})" → "${nextTermLabel}"`);
      prevVals.term_id = transaction.term_id;
      newVals.term_id = termId;
    }
    if (Math.abs(parsedAmount - transaction.amount) > 0.001) {
      changes.push(`Amount: Gh¢ ${transaction.amount.toFixed(2)} → Gh¢ ${parsedAmount.toFixed(2)}`);
      prevVals.amount = transaction.amount;
      newVals.amount = parsedAmount;
    }
    if (paidBy.trim() !== transaction.paid_by) {
      changes.push(`Paid By: "${transaction.paid_by}" → "${paidBy.trim()}"`);
      prevVals.paid_by = transaction.paid_by;
      newVals.paid_by = paidBy.trim();
    }
    if (narration.trim() !== (transaction.narration || '')) {
      changes.push(`Narration: "${transaction.narration || ''}" → "${narration.trim()}"`);
      prevVals.narration = transaction.narration || '';
      newVals.narration = narration.trim();
    }
    if (classSnapshot.trim() !== transaction.student_class_snapshot) {
      changes.push(`Class Snapshot: "${transaction.student_class_snapshot}" → "${classSnapshot.trim()}"`);
      prevVals.student_class_snapshot = transaction.student_class_snapshot;
      newVals.student_class_snapshot = classSnapshot.trim();
    }
    if (phoneSnapshot.trim() !== (transaction.guardian_phone_snapshot || '')) {
      changes.push(`Phone Snapshot: "${transaction.guardian_phone_snapshot || ''}" → "${phoneSnapshot.trim()}"`);
      prevVals.guardian_phone_snapshot = transaction.guardian_phone_snapshot || '';
      newVals.guardian_phone_snapshot = phoneSnapshot.trim();
    }
    if (createdAtInput !== originalDateInput) {
      changes.push(`Payment Date/Time: "${originalDateInput.replace('T', ' ')}" → "${createdAtInput.replace('T', ' ')}"`);
      prevVals.created_at = transaction.created_at;
      newVals.created_at = createdAtInput;
    }

    if (changes.length === 0) {
      setError('No fields were modified. Change at least one field to save a correction.');
      return;
    }

    const sqlDateTime = createdAtInput.replace('T', ' ') + ':00';

    setSubmitting(true);
    try {
      const res = await window.electronAPI.invoke('db-query', {
        query: `
          UPDATE transactions
          SET student_id = @studentId,
              product_id = @productId,
              term_id = @termId,
              amount = @amount,
              paid_by = @paidBy,
              narration = @narration,
              student_class_snapshot = @classSnap,
              guardian_phone_snapshot = @phoneSnap,
              created_at = CONVERT(DATETIME, @createdAtSql, 120)
          WHERE id = @id
        `,
        params: [
          { name: 'id', value: transaction.id },
          { name: 'studentId', value: selectedStudentId },
          { name: 'productId', value: productId },
          { name: 'termId', value: termId },
          { name: 'amount', value: parsedAmount },
          { name: 'paidBy', value: paidBy.trim() },
          { name: 'narration', value: narration.trim() || 'Deposit' },
          { name: 'classSnap', value: classSnapshot.trim() },
          { name: 'phoneSnap', value: phoneSnapshot.trim() },
          { name: 'createdAtSql', value: sqlDateTime }
        ]
      });

      if (!res.success) {
        setError(res.error || 'Failed to update transaction.');
        return;
      }

      await recordTransactionAdjustment({
        transactionId: transaction.id,
        receiptNumber: transaction.receipt_number,
        actionType: 'CORRECTION',
        previousValues: prevVals,
        newValues: newVals,
        reason: reason.trim(),
        userId: currentUser.id,
        auditAction: 'CORRECT_TRANSACTION',
        auditDetails: `DEV corrected Receipt ${transaction.receipt_number}. Changes: [${changes.join('; ')}]. Reason: "${reason.trim()}"`
      });

      onCompleted(
        'Transaction Corrected',
        `Receipt ${transaction.receipt_number} has been updated and logged in the audit trail.`
      );
    } catch (err: any) {
      setError(err.message || 'Unexpected error while correcting transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 10450 }}>
      <div className="modal-content animate-scale-in" style={{ maxWidth: '720px', width: '95%' }}>
        <div
          style={{
            padding: '18px 24px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={20} style={{ color: '#7c3aed' }} />
            <h3 style={{ fontSize: '1.15rem', fontWeight: 750, margin: 0 }}>
              DEV Transaction Controls &mdash; <span style={{ fontFamily: 'monospace' }}>{transaction.receipt_number}</span>
            </h3>
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose} style={{ padding: '4px 8px' }}>
            ✕
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', padding: '0 24px', backgroundColor: 'var(--bg-secondary)' }}>
          {transaction.status === 'VOIDED' && (
            <button
              type="button"
              onClick={() => { setActiveMode('unvoid'); setError(null); }}
              style={{
                padding: '10px 16px',
                border: 'none',
                backgroundColor: 'transparent',
                borderBottom: activeMode === 'unvoid' ? '2px solid #059669' : '2px solid transparent',
                color: activeMode === 'unvoid' ? '#059669' : 'var(--text-secondary)',
                fontWeight: 650,
                fontSize: '0.88rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <RotateCcw size={14} /> Undo Void
            </button>
          )}
          <button
            type="button"
            onClick={() => { setActiveMode('edit'); setError(null); }}
            style={{
              padding: '10px 16px',
              border: 'none',
              backgroundColor: 'transparent',
              borderBottom: activeMode === 'edit' ? '2px solid var(--accent-primary)' : '2px solid transparent',
              color: activeMode === 'edit' ? 'var(--accent-primary)' : 'var(--text-secondary)',
              fontWeight: 650,
              fontSize: '0.88rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <Edit3 size={14} /> Correct Transaction
          </button>
          <button
            type="button"
            onClick={() => { setActiveMode('history'); setError(null); }}
            style={{
              padding: '10px 16px',
              border: 'none',
              backgroundColor: 'transparent',
              borderBottom: activeMode === 'history' ? '2px solid #7c3aed' : '2px solid transparent',
              color: activeMode === 'history' ? '#7c3aed' : 'var(--text-secondary)',
              fontWeight: 650,
              fontSize: '0.88rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <History size={14} /> Adjustment Log ({adjustments.length})
          </button>
        </div>

        <div style={{ padding: '20px 24px', maxHeight: '75vh', overflowY: 'auto' }}>
          {activeMode === 'unvoid' && (
            <form onSubmit={handleUnvoidSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div
                style={{
                  padding: '14px 16px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.88rem',
                  color: '#991b1b',
                  lineHeight: 1.5
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 750, marginBottom: '6px' }}>
                  <AlertTriangle size={16} /> Current Void Details
                </div>
                <div><strong>Student:</strong> {transaction.student_name} ({transaction.student_id_code})</div>
                <div><strong>Amount:</strong> Gh¢ {transaction.amount.toFixed(2)} &bull; <strong>Product:</strong> {transaction.product_name}</div>
                <div><strong>Voided By:</strong> {transaction.voided_by_username || 'Unknown'} {transaction.voided_at ? `on ${formatDateTime(transaction.voided_at)}` : ''}</div>
                <div><strong>Void Reason:</strong> {transaction.void_reason || 'No reason recorded'}</div>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Reason for Undoing Void (Required)</label>
                <textarea
                  className="form-control"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Voided accidentally by cashier; deposit verified in daily cash reconciliation"
                  required
                />
              </div>

              {error && (
                <div style={{ padding: '10px 12px', color: 'var(--accent-danger)', backgroundColor: 'var(--accent-danger-light)', borderRadius: 'var(--radius-sm)', fontSize: '0.88rem' }}>
                  {error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-color)', paddingTop: '14px' }}>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || !reason.trim()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <RotateCcw size={15} />
                  {submitting ? 'Restoring...' : 'Restore to POSTED'}
                </button>
              </div>
            </form>
          )}

          {activeMode === 'edit' && (
            <form onSubmit={handleEditSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Student Picker */}
              <div className="form-group" style={{ position: 'relative', marginBottom: 0 }}>
                <label className="form-label">Student</label>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input
                    type="text"
                    className="form-control"
                    value={showStudentDropdown ? studentSearch : selectedStudentLabel}
                    onFocus={() => {
                      setShowStudentDropdown(true);
                      setStudentSearch('');
                    }}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student by name or ID..."
                  />
                  {showStudentDropdown && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowStudentDropdown(false)}
                      style={{ whiteSpace: 'nowrap' }}
                    >
                      Keep Current
                    </button>
                  )}
                </div>

                {showStudentDropdown && studentResults.length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      zIndex: 50,
                      backgroundColor: '#ffffff',
                      border: '1px solid var(--accent-primary)',
                      borderRadius: 'var(--radius-sm)',
                      maxHeight: '170px',
                      overflowY: 'auto',
                      boxShadow: '0 10px 25px rgba(0,0,0,0.12)',
                      marginTop: '4px'
                    }}
                  >
                    {studentResults.map((s) => (
                      <div
                        key={s.id}
                        onClick={() => {
                          setSelectedStudentId(s.id);
                          setSelectedStudentLabel(`${s.full_name} (${s.student_id})`);
                          setClassSnapshot(s.grade_class);
                          setPhoneSnapshot(s.guardian_phone);
                          setShowStudentDropdown(false);
                        }}
                        style={{
                          padding: '8px 12px',
                          cursor: 'pointer',
                          borderBottom: '1px solid var(--border-color)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '0.86rem'
                        }}
                      >
                        <span>
                          <Search size={12} style={{ marginRight: '6px', color: 'var(--text-tertiary)' }} />
                          <strong>{s.full_name}</strong> ({s.grade_class})
                        </span>
                        <span style={{ fontFamily: 'monospace', color: 'var(--accent-primary)' }}>{s.student_id}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Fee Product</label>
                  <select
                    className="form-control"
                    value={productId}
                    onChange={(e) => setProductId(parseInt(e.target.value, 10))}
                    required
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.is_active ? '' : ' (Inactive)'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Academic Term</label>
                  <select
                    className="form-control"
                    value={termId}
                    onChange={(e) => setTermId(parseInt(e.target.value, 10))}
                    required
                  >
                    {terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.term_name} ({t.academic_year}){t.is_active ? ' ★' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Amount (Gh¢)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-control"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Payment Date &amp; Time</label>
                  <input
                    type="datetime-local"
                    className="form-control"
                    value={createdAtInput}
                    onChange={(e) => setCreatedAtInput(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Paid By (Depositor)</label>
                  <input
                    type="text"
                    className="form-control"
                    value={paidBy}
                    onChange={(e) => setPaidBy(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Narration / Memo</label>
                  <input
                    type="text"
                    className="form-control"
                    value={narration}
                    onChange={(e) => setNarration(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Class Snapshot</label>
                  <input
                    type="text"
                    className="form-control"
                    value={classSnapshot}
                    onChange={(e) => setClassSnapshot(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Guardian Phone Snapshot</label>
                  <input
                    type="text"
                    className="form-control"
                    value={phoneSnapshot}
                    onChange={(e) => setPhoneSnapshot(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Reason for Correction (Required)</label>
                <textarea
                  className="form-control"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Teller posted to wrong student / wrong amount keyed in"
                  required
                />
              </div>

              {error && (
                <div style={{ padding: '10px 12px', color: 'var(--accent-danger)', backgroundColor: 'var(--accent-danger-light)', borderRadius: 'var(--radius-sm)', fontSize: '0.88rem' }}>
                  {error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-color)', paddingTop: '14px' }}>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || !reason.trim()}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <Edit3 size={15} />
                  {submitting ? 'Saving Correction...' : 'Save Correction'}
                </button>
              </div>
            </form>
          )}

          {activeMode === 'history' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {loadingAdjustments ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div className="skeleton skeleton-row" />
                  <div className="skeleton skeleton-row" />
                </div>
              ) : adjustments.length === 0 ? (
                <div style={{ padding: '32px 20px', textAlign: 'center', border: '1px dashed var(--border-color)', borderRadius: 'var(--radius-sm)', color: 'var(--text-secondary)' }}>
                  No DEV corrections or void reversals have been recorded for this transaction.
                </div>
              ) : (
                adjustments.map((adj) => (
                  <div
                    key={adj.id}
                    style={{
                      padding: '12px 14px',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-secondary)',
                      fontSize: '0.84rem'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '4px',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          backgroundColor: adj.action_type === 'UNVOID' ? '#d1fae5' : '#ede9fe',
                          color: adj.action_type === 'UNVOID' ? '#065f46' : '#5b21b6'
                        }}
                      >
                        {adj.action_type}
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', color: 'var(--text-secondary)', fontSize: '0.78rem' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <User size={12} /> {adj.adjusted_by_username}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Clock size={12} /> {formatDateTime(adj.adjusted_at)}
                        </span>
                      </span>
                    </div>
                    <div style={{ marginBottom: '4px' }}>
                      <strong>Reason:</strong> {adj.reason}
                    </div>
                    <div style={{ fontSize: '0.76rem', fontFamily: 'monospace', color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                      <div>Before: {adj.previous_values}</div>
                      <div>After: {adj.new_values}</div>
                    </div>
                  </div>
                ))
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)', paddingTop: '12px' }}>
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
