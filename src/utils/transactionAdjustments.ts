export interface TransactionAdjustmentRecord {
  id: number;
  transaction_id: number;
  receipt_number: string;
  action_type: string;
  previous_values: string;
  new_values: string;
  reason: string;
  adjusted_by_username: string;
  adjusted_at: string;
}

let adjustmentTableEnsuredPromise: Promise<boolean> | null = null;

/**
 * Ensures the transaction_adjustments table exists in SQL Server (idempotent).
 */
export async function ensureTransactionAdjustmentsTable(): Promise<boolean> {
  if (!adjustmentTableEnsuredPromise) {
    adjustmentTableEnsuredPromise = (async () => {
      try {
        const res = await window.electronAPI.invoke('db-query', {
          query: `
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='transaction_adjustments' AND xtype='U')
            BEGIN
              CREATE TABLE transaction_adjustments (
                id INT IDENTITY(1,1) PRIMARY KEY,
                transaction_id INT FOREIGN KEY REFERENCES transactions(id) NOT NULL,
                receipt_number VARCHAR(50) NOT NULL,
                action_type VARCHAR(30) NOT NULL,
                previous_values NVARCHAR(MAX) NULL,
                new_values NVARCHAR(MAX) NULL,
                reason NVARCHAR(500) NOT NULL,
                adjusted_by INT FOREIGN KEY REFERENCES users(id) NOT NULL,
                adjusted_at DATETIME DEFAULT GETDATE() NOT NULL
              );
              CREATE INDEX IX_transaction_adjustments_tx_id ON transaction_adjustments(transaction_id);
            END
          `
        });
        if (!res.success) {
          console.error('Failed to ensure transaction_adjustments table:', res.error);
          adjustmentTableEnsuredPromise = null;
          return false;
        }
        return true;
      } catch (err) {
        console.error('Error ensuring transaction_adjustments table:', err);
        adjustmentTableEnsuredPromise = null;
        return false;
      }
    })();
  }
  return adjustmentTableEnsuredPromise;
}

export async function fetchTransactionAdjustments(
  transactionId: number
): Promise<TransactionAdjustmentRecord[]> {
  await ensureTransactionAdjustmentsTable();
  const res = await window.electronAPI.invoke('db-query', {
    query: `
      SELECT ta.id, ta.transaction_id, ta.receipt_number, ta.action_type,
             ta.previous_values, ta.new_values, ta.reason, ta.adjusted_at,
             ISNULL(u.username, 'Unknown') AS adjusted_by_username
      FROM transaction_adjustments ta
      LEFT JOIN users u ON ta.adjusted_by = u.id
      WHERE ta.transaction_id = @txId
      ORDER BY ta.adjusted_at DESC
    `,
    params: [{ name: 'txId', value: transactionId }]
  });
  if (res.success && res.recordset) {
    return res.recordset as TransactionAdjustmentRecord[];
  }
  return [];
}

export async function recordTransactionAdjustment(params: {
  transactionId: number;
  receiptNumber: string;
  actionType: 'UNVOID' | 'CORRECTION';
  previousValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  reason: string;
  userId: number;
  auditAction: string;
  auditDetails: string;
}): Promise<{ success: boolean; error?: string }> {
  await ensureTransactionAdjustmentsTable();

  const res = await window.electronAPI.invoke('db-query', {
    query: `
      INSERT INTO transaction_adjustments (
        transaction_id, receipt_number, action_type, previous_values, new_values, reason, adjusted_by
      )
      VALUES (
        @txId, @receiptNo, @actionType, @prevVals, @newVals, @reason, @userId
      )
    `,
    params: [
      { name: 'txId', value: params.transactionId },
      { name: 'receiptNo', value: params.receiptNumber },
      { name: 'actionType', value: params.actionType },
      { name: 'prevVals', value: JSON.stringify(params.previousValues) },
      { name: 'newVals', value: JSON.stringify(params.newValues) },
      { name: 'reason', value: params.reason },
      { name: 'userId', value: params.userId }
    ]
  });

  if (!res.success) {
    return { success: false, error: res.error || 'Failed to log transaction adjustment.' };
  }

  await window.electronAPI.invoke('db-query', {
    query: 'INSERT INTO audit_logs (user_id, action, details) VALUES (@user, @action, @details)',
    params: [
      { name: 'user', value: params.userId },
      { name: 'action', value: params.auditAction },
      { name: 'details', value: params.auditDetails }
    ]
  });

  return { success: true };
}

/**
 * Formats a Date or ISO string to an HTML datetime-local input value (YYYY-MM-DDTHH:mm).
 */
export function toDateTimeLocalValue(input: string | Date | null | undefined): string {
  if (!input) return '';
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
