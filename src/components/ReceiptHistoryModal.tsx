import React, { useState, useEffect, useCallback } from 'react';
import { History, RefreshCw, AlertTriangle, Printer, User, Clock, FileText } from 'lucide-react';
import {
  type ReceiptGenerationRecord,
  fetchReceiptHistory,
  formatDateTime
} from '../utils/receiptUtils';

export interface ReceiptHistoryTransactionSummary {
  id: number;
  receipt_number: string;
  student_name: string;
  student_id_code: string;
  amount: number;
  created_at: string;
  cashier_username: string;
  status?: string;
}

interface ReceiptHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  transaction: ReceiptHistoryTransactionSummary | null;
  onOpenPrintPreview?: () => void;
}

export const ReceiptHistoryModal: React.FC<ReceiptHistoryModalProps> = ({
  isOpen,
  onClose,
  transaction,
  onOpenPrintPreview
}) => {
  const [records, setRecords] = useState<ReceiptGenerationRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const transactionId = transaction?.id;

  const loadHistory = useCallback(async () => {
    if (!transactionId) return;
    setLoading(true);
    try {
      const data = await fetchReceiptHistory(transactionId);
      setRecords(data);
    } catch (err) {
      console.error('Failed to load receipt generation history:', err);
    } finally {
      setLoading(false);
    }
  }, [transactionId]);

  useEffect(() => {
    if (isOpen && transactionId) {
      loadHistory();
    }
  }, [isOpen, transactionId, loadHistory]);

  if (!isOpen || !transaction) return null;

  const hasMultipleCopies = records.length > 1;

  return (
    <div className="modal-overlay" style={{ zIndex: 10400 }}>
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
          <h3 style={{ fontSize: '1.15rem', fontWeight: 750, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <History size={18} style={{ color: 'var(--accent-primary)' }} />
            Receipt Generation History
          </h3>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadHistory}
              style={{ padding: '5px 10px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
              title="Refresh history"
            >
              <RefreshCw size={13} /> Refresh
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              style={{ padding: '4px 8px' }}
            >
              ✕
            </button>
          </div>
        </div>

        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Transaction Summary Card */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '12px',
              padding: '14px 16px',
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-sm)'
            }}
          >
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
                Receipt Number
              </div>
              <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '0.92rem', color: 'var(--accent-primary)', marginTop: '2px' }}>
                {transaction.receipt_number}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
                Student
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', marginTop: '2px' }}>
                {transaction.student_name}
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                {transaction.student_id_code}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
                Amount Paid
              </div>
              <div style={{ fontWeight: 800, fontSize: '0.95rem', marginTop: '2px' }}>
                Gh¢ {transaction.amount.toFixed(2)}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                Cashier: <strong>{transaction.cashier_username}</strong>
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-tertiary)' }}>
                Original Payment Time
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.84rem', marginTop: '2px' }}>
                {formatDateTime(transaction.created_at)}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                Total Copies: <strong>{records.length}</strong>
              </div>
            </div>
          </div>

          {/* Multi-copy Fraud Prevention Notice */}
          {hasMultipleCopies && (
            <div
              style={{
                display: 'flex',
                gap: '10px',
                alignItems: 'flex-start',
                padding: '12px 14px',
                backgroundColor: '#fef3c7',
                border: '1px solid #f59e0b',
                borderRadius: 'var(--radius-sm)',
                color: '#92400e',
                fontSize: '0.84rem',
                lineHeight: 1.4
              }}
            >
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '1px', color: '#d97706' }} />
              <div>
                <strong>Multiple Receipts Generated ({records.length} copies):</strong> All copies below belong to this{' '}
                <strong>single payment</strong> (Receipt <code>{transaction.receipt_number}</code> posted on{' '}
                {formatDateTime(transaction.created_at)}). Do not treat reprinted copies as separate deposits.
              </div>
            </div>
          )}

          {/* Generation History Table */}
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 0' }}>
              <div className="skeleton skeleton-row" />
              <div className="skeleton skeleton-row" />
            </div>
          ) : records.length === 0 ? (
            <div
              style={{
                padding: '32px 20px',
                textAlign: 'center',
                border: '1px dashed var(--border-color)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text-secondary)'
              }}
            >
              <FileText size={32} style={{ color: 'var(--text-tertiary)', marginBottom: '8px' }} />
              <p style={{ fontWeight: 600, marginBottom: '4px' }}>No Recorded Receipt Prints Yet</p>
              <p style={{ fontSize: '0.83rem', color: 'var(--text-tertiary)', margin: 0 }}>
                Each time a receipt is printed for this transaction, the copy number, timestamp, and user will be logged here.
              </p>
            </div>
          ) : (
            <div className="table-container" style={{ maxHeight: '280px', overflowY: 'auto' }}>
              <table className="custom-table" style={{ fontSize: '0.86rem' }}>
                <thead>
                  <tr>
                    <th style={{ width: '24%' }}>Copy / Type</th>
                    <th style={{ width: '36%' }}>Generated Date &amp; Time</th>
                    <th style={{ width: '24%' }}>Generated By</th>
                    <th style={{ width: '16%', textAlign: 'right' }}>Format</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((rec) => {
                    const isOriginal = rec.copy_number === 1;
                    return (
                      <tr key={rec.id}>
                        <td>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 8px',
                              borderRadius: '4px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              backgroundColor: isOriginal ? 'var(--accent-success-light)' : '#fee2e2',
                              color: isOriginal ? 'var(--accent-success-hover)' : '#b91c1c'
                            }}
                          >
                            Copy #{rec.copy_number} &bull; {isOriginal ? 'ORIGINAL' : 'REPRINT'}
                          </span>
                        </td>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
                            <Clock size={13} style={{ color: 'var(--text-tertiary)' }} />
                            {formatDateTime(rec.generated_at)}
                          </span>
                        </td>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 650 }}>
                            <User size={13} style={{ color: 'var(--text-tertiary)' }} />
                            {rec.generated_by_username}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right', fontFamily: 'monospace', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                          {rec.paper_size || 'Standard'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Footer Actions */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', borderTop: '1px solid var(--border-color)', paddingTop: '14px' }}>
            {onOpenPrintPreview && transaction.status !== 'VOIDED' && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  onClose();
                  onOpenPrintPreview();
                }}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <Printer size={15} /> Print / Reprint Receipt
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
