import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Printer, AlertTriangle, History, ShieldCheck } from 'lucide-react';
import {
  type OrgConfig,
  type ReceiptData,
  type ReceiptGenerationRecord,
  type ReceiptOrientation,
  type ReceiptPaperSize,
  fetchNextPrintMeta,
  fetchReceiptHistory,
  formatDateTime,
  generateReceiptHtml,
  recordReceiptGeneration
} from '../utils/receiptUtils';

interface ReceiptPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  receiptData: ReceiptData | null;
  orgConfig: OrgConfig;
  currentUser: { id: number; username: string; role: string };
  onPrintRecorded?: (transactionId: number, totalPrints: number) => void;
  onViewHistory?: () => void;
  boldToggleId?: string;
}

export const ReceiptPreviewModal: React.FC<ReceiptPreviewModalProps> = ({
  isOpen,
  onClose,
  receiptData,
  orgConfig,
  currentUser,
  onPrintRecorded,
  onViewHistory,
  boldToggleId = 'receipt-bold-toggle'
}) => {
  const [receiptSize, setReceiptSize] = useState<ReceiptPaperSize>('A4');
  const [receiptOrientation, setReceiptOrientation] = useState<ReceiptOrientation>('portrait');
  const [receiptFontSize, setReceiptFontSize] = useState<number>(10);
  const [receiptFontBold, setReceiptFontBold] = useState<boolean>(true);

  const [priorPrints, setPriorPrints] = useState<ReceiptGenerationRecord[]>([]);
  const [nextCopyNumber, setNextCopyNumber] = useState<number>(1);
  const [previewGeneratedAt, setPreviewGeneratedAt] = useState<string>('');
  const [printing, setPrinting] = useState(false);

  const fallbackCopyNumber = receiptData?.copyNumber || 1;
  const transactionId = receiptData?.transactionId;

  const refreshPrintMetadata = useCallback(async (txId: number) => {
    try {
      const [history, meta] = await Promise.all([
        fetchReceiptHistory(txId),
        fetchNextPrintMeta(txId)
      ]);
      setPriorPrints(history);
      setNextCopyNumber(meta.nextCopyNumber);
      setPreviewGeneratedAt(meta.serverNow);
    } catch (err) {
      console.error('Error loading print metadata:', err);
      setPriorPrints([]);
      setNextCopyNumber(fallbackCopyNumber);
      setPreviewGeneratedAt(formatDateTime(new Date()));
    }
  }, [fallbackCopyNumber]);

  useEffect(() => {
    if (isOpen && transactionId) {
      refreshPrintMetadata(transactionId);
    }
  }, [isOpen, transactionId, refreshPrintMetadata]);

  const enrichedPreviewData: ReceiptData | null = useMemo(() => {
    if (!receiptData) return null;
    return {
      ...receiptData,
      printedBy: currentUser.username,
      copyNumber: nextCopyNumber,
      generatedAt: previewGeneratedAt || formatDateTime(new Date())
    };
  }, [receiptData, currentUser.username, nextCopyNumber, previewGeneratedAt]);

  const previewHtml = useMemo(() => {
    if (!enrichedPreviewData) return '';
    return generateReceiptHtml(
      enrichedPreviewData,
      orgConfig,
      receiptSize,
      receiptOrientation,
      receiptFontSize,
      receiptFontBold
    );
  }, [enrichedPreviewData, orgConfig, receiptSize, receiptOrientation, receiptFontSize, receiptFontBold]);

  if (!isOpen || !receiptData || !enrichedPreviewData) return null;

  const isReprint = nextCopyNumber > 1;
  const lastPrint = priorPrints.length > 0 ? priorPrints[priorPrints.length - 1] : null;

  const handlePrint = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      // Fetch fresh copy number and synchronized SQL Server timestamp right before printing
      const meta = await fetchNextPrintMeta(receiptData.transactionId);
      const printData: ReceiptData = {
        ...receiptData,
        printedBy: currentUser.username,
        copyNumber: meta.nextCopyNumber,
        generatedAt: meta.serverNow
      };

      const printHtml = generateReceiptHtml(
        printData,
        orgConfig,
        receiptSize,
        receiptOrientation,
        receiptFontSize,
        receiptFontBold
      );

      const printRes = await window.electronAPI.invoke('print-receipt', printHtml, {
        pageSize: receiptSize,
        landscape: receiptOrientation === 'landscape'
      });

      if (printRes?.success) {
        const formatLabel =
          receiptSize === '80mm' || receiptSize === '58mm'
            ? receiptSize
            : `${receiptSize} ${receiptOrientation}`;

        const recRes = await recordReceiptGeneration({
          transactionId: receiptData.transactionId,
          receiptNumber: receiptData.receiptNo,
          userId: currentUser.id,
          username: currentUser.username,
          paperSize: formatLabel,
          studentName: receiptData.studentName,
          amount: receiptData.amount,
          serverNowSql: meta.serverNowSql
        });

        await refreshPrintMetadata(receiptData.transactionId);
        if (recRes.success && onPrintRecorded) {
          onPrintRecorded(receiptData.transactionId, recRes.copyNumber);
        }
      }
    } catch (err) {
      console.error('Error during receipt printing:', err);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 10300 }}>
      <div className="modal-content animate-scale-in" style={{ maxWidth: '920px', width: '95%', padding: '20px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '12px',
            borderBottom: '1px solid var(--border-color)',
            paddingBottom: '12px'
          }}
        >
          <h3 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0 }}>
            Receipt Preview ({receiptSize}{' '}
            {receiptSize !== '80mm' && receiptSize !== '58mm'
              ? receiptOrientation.charAt(0).toUpperCase() + receiptOrientation.slice(1)
              : ''}
            )
          </h3>
          <button className="btn btn-secondary" onClick={onClose} style={{ padding: '4px 8px' }}>
            ✕
          </button>
        </div>

        {/* Anti-Fraud Copy Status & History Banner */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '10px',
            marginBottom: '12px',
            padding: '10px 14px',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: isReprint ? '#fef3c7' : '#f0fdf4',
            border: isReprint ? '1px solid #f59e0b' : '1px solid #bbf7d0',
            color: isReprint ? '#92400e' : '#166534',
            fontSize: '0.84rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1 }}>
            {isReprint ? (
              <AlertTriangle size={17} style={{ flexShrink: 0, color: '#d97706' }} />
            ) : (
              <ShieldCheck size={17} style={{ flexShrink: 0, color: '#16a34a' }} />
            )}
            <div>
              {isReprint ? (
                <>
                  <strong>Reprint Warning — Copy #{nextCopyNumber}:</strong> Receipt{' '}
                  <code style={{ fontWeight: 700 }}>{receiptData.receiptNo}</code> has already been printed{' '}
                  <strong>
                    {priorPrints.length} {priorPrints.length === 1 ? 'time' : 'times'}
                  </strong>
                  {lastPrint && (
                    <>
                      {' '}
                      (last by <strong>{lastPrint.generated_by_username}</strong> on{' '}
                      {formatDateTime(lastPrint.generated_at)})
                    </>
                  )}
                  . This print will be stamped as a <strong>REPRINT</strong>.
                </>
              ) : (
                <>
                  <strong>Original Copy (#1):</strong> Receipt{' '}
                  <code style={{ fontWeight: 700 }}>{receiptData.receiptNo}</code> &bull; Paid on{' '}
                  <strong>{receiptData.paymentDateTime}</strong> (Received by <strong>{receiptData.receivedBy}</strong>)
                </>
              )}
            </div>
          </div>

          {onViewHistory && priorPrints.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onViewHistory}
              style={{
                padding: '5px 10px',
                fontSize: '0.78rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                backgroundColor: '#ffffff'
              }}
            >
              <History size={13} /> Print History ({priorPrints.length})
            </button>
          )}
        </div>

        {/* Sizing, Orientation & Font Controls */}
        <div
          style={{
            display: 'flex',
            gap: '16px',
            marginBottom: '16px',
            padding: '12px',
            backgroundColor: '#f8fafc',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-color)',
            alignItems: 'center',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', marginRight: '8px' }}>
              Paper Size:
            </label>
            <select
              value={receiptSize}
              onChange={(e) => {
                const size = e.target.value as ReceiptPaperSize;
                setReceiptSize(size);
                if (size === '80mm' || size === '58mm') {
                  setReceiptOrientation('portrait');
                }
              }}
              className="form-control"
              style={{ width: '150px', display: 'inline-block', padding: '6px 10px', height: 'auto' }}
            >
              <option value="A4">A4 (Full Page)</option>
              <option value="A5">A5 (Standard)</option>
              <option value="A6">A6</option>
              <option value="80mm">Thermal 80mm</option>
              <option value="58mm">Thermal 58mm</option>
            </select>
          </div>

          {(receiptSize === 'A5' || receiptSize === 'A4' || receiptSize === 'A6') && (
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', marginRight: '8px' }}>
                Orientation:
              </label>
              <select
                value={receiptOrientation}
                onChange={(e) => setReceiptOrientation(e.target.value as ReceiptOrientation)}
                className="form-control"
                style={{ width: '120px', display: 'inline-block', padding: '6px 10px', height: 'auto' }}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              borderLeft: '1px solid #cbd5e1',
              paddingLeft: '16px'
            }}
          >
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Font Size (pt):</span>
            <input
              type="range"
              min="8"
              max="18"
              value={receiptFontSize}
              onChange={(e) => setReceiptFontSize(parseInt(e.target.value, 10))}
              style={{ width: '100px', cursor: 'pointer' }}
            />
            <input
              type="number"
              min="8"
              max="18"
              value={receiptFontSize}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                if (!isNaN(val)) setReceiptFontSize(Math.min(18, Math.max(8, val)));
              }}
              className="form-control"
              style={{ width: '55px', padding: '4px 6px', textAlign: 'center', height: '30px', display: 'inline-block' }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              borderLeft: '1px solid #cbd5e1',
              paddingLeft: '16px'
            }}
          >
            <input
              type="checkbox"
              id={boldToggleId}
              checked={receiptFontBold}
              onChange={(e) => setReceiptFontBold(e.target.checked)}
              style={{ width: '16px', height: '16px', cursor: 'pointer' }}
            />
            <label
              htmlFor={boldToggleId}
              style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer', margin: 0 }}
            >
              Bold Text
            </label>
          </div>
        </div>

        {/* Receipt iframe preview scaled & centered */}
        <div
          style={{
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
            backgroundColor: '#e2e8f0',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'flex-start',
            padding: '24px 16px',
            maxHeight: '60vh',
            overflow: 'auto'
          }}
        >
          <iframe
            title="Receipt Preview"
            srcDoc={previewHtml}
            style={{
              width:
                receiptSize === 'A5'
                  ? receiptOrientation === 'landscape'
                    ? '210mm'
                    : '148mm'
                  : receiptSize === 'A4'
                  ? receiptOrientation === 'landscape'
                    ? '297mm'
                    : '210mm'
                  : receiptSize === 'A6'
                  ? receiptOrientation === 'landscape'
                    ? '148mm'
                    : '105mm'
                  : receiptSize === '80mm'
                  ? '80mm'
                  : '58mm',
              height:
                receiptSize === 'A5'
                  ? receiptOrientation === 'landscape'
                    ? '148mm'
                    : '210mm'
                  : receiptSize === 'A4'
                  ? receiptOrientation === 'landscape'
                    ? '210mm'
                    : '297mm'
                  : receiptSize === 'A6'
                  ? receiptOrientation === 'landscape'
                    ? '105mm'
                    : '148mm'
                  : receiptSize === '80mm'
                  ? '190mm'
                  : '165mm',
              maxWidth: '100%',
              border: '1px solid #cbd5e1',
              borderRadius: '4px',
              boxShadow: '0 4px 20px rgba(0, 0, 0, 0.15)',
              backgroundColor: 'white',
              display: 'block',
              margin: '0 auto'
            }}
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '12px',
            marginTop: '16px',
            borderTop: '1px solid var(--border-color)',
            paddingTop: '16px'
          }}
        >
          <button className="btn btn-secondary" onClick={onClose}>
            Close Preview
          </button>
          <button
            className="btn btn-primary"
            disabled={printing || receiptData.status === 'VOIDED'}
            onClick={handlePrint}
            style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}
          >
            <Printer size={16} />
            {printing ? 'Printing...' : isReprint ? `Print Reprint (Copy #${nextCopyNumber})` : 'Print Receipt'}
          </button>
        </div>
      </div>
    </div>
  );
};
