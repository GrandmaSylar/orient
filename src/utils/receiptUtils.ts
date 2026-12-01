export interface OrgConfig {
  org_name: string;
  location: string;
  telephone: string;
  school_name: string;
  logo_url?: string;
}

export interface ReceiptGenerationRecord {
  id: number;
  transaction_id: number;
  receipt_number: string;
  copy_number: number;
  paper_size: string | null;
  event_type: string;
  generated_at: string;
  generated_by_username: string;
}

export interface ReceiptData {
  transactionId: number;
  receiptNo: string;
  studentName: string;
  studentId: string;
  studentClass: string;
  termName: string;
  year: string;
  amount: number;
  amountWords: string;
  paymentDate: string;
  paymentDateTime: string;
  paymentRawAt?: string;
  guardianPhone: string;
  paidBy: string;
  receivedBy: string;
  printedBy: string;
  generatedAt?: string;
  copyNumber: number;
  status?: string;
}

export type ReceiptPaperSize = 'A5' | 'A4' | 'A6' | '80mm' | '58mm';
export type ReceiptOrientation = 'portrait' | 'landscape';

export const DEFAULT_ORG_CONFIG: OrgConfig = {
  org_name: 'CO-OPERATIVE CREDIT UNION',
  location: 'OFFICIAL RECEIPT',
  telephone: 'TEL: 0244757447/0207447016',
  school_name: 'Space Academy',
  logo_url: ''
};

let tableEnsuredPromise: Promise<boolean> | null = null;

/**
 * Ensures the receipt_generations table exists in SQL Server (idempotent).
 * Safe to call on existing production databases without re-running dbInit.
 */
export async function ensureReceiptHistoryTable(): Promise<boolean> {
  if (!tableEnsuredPromise) {
    tableEnsuredPromise = (async () => {
      try {
        const res = await window.electronAPI.invoke('db-query', {
          query: `
            IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='receipt_generations' AND xtype='U')
            BEGIN
              CREATE TABLE receipt_generations (
                id INT IDENTITY(1,1) PRIMARY KEY,
                transaction_id INT FOREIGN KEY REFERENCES transactions(id) NOT NULL,
                receipt_number VARCHAR(50) NOT NULL,
                generated_by INT FOREIGN KEY REFERENCES users(id) NOT NULL,
                copy_number INT NOT NULL DEFAULT 1,
                paper_size VARCHAR(20) NULL,
                event_type VARCHAR(20) NOT NULL DEFAULT 'ORIGINAL',
                generated_at DATETIME DEFAULT GETDATE() NOT NULL
              );
              CREATE INDEX IX_receipt_generations_tx_id ON receipt_generations(transaction_id);
            END
          `
        });
        if (!res.success) {
          console.error('Failed to ensure receipt_generations table:', res.error);
          tableEnsuredPromise = null;
          return false;
        }
        return true;
      } catch (err) {
        console.error('Error ensuring receipt_generations table:', err);
        tableEnsuredPromise = null;
        return false;
      }
    })();
  }
  return tableEnsuredPromise;
}

/**
 * Fetches full receipt generation/print history for a given transaction.
 */
export async function fetchReceiptHistory(transactionId: number): Promise<ReceiptGenerationRecord[]> {
  await ensureReceiptHistoryTable();
  const res = await window.electronAPI.invoke('db-query', {
    query: `
      SELECT rg.id, rg.transaction_id, rg.receipt_number, rg.copy_number,
             rg.paper_size, rg.event_type, rg.generated_at,
             ISNULL(u.username, 'Unknown') AS generated_by_username
      FROM receipt_generations rg
      LEFT JOIN users u ON rg.generated_by = u.id
      WHERE rg.transaction_id = @txId
      ORDER BY rg.copy_number ASC, rg.generated_at ASC
    `,
    params: [{ name: 'txId', value: transactionId }]
  });

  if (res.success && res.recordset) {
    return res.recordset as ReceiptGenerationRecord[];
  }
  return [];
}

/**
 * Fetches the next copy number and synchronized SQL Server timestamp before printing.
 */
export async function fetchNextPrintMeta(transactionId: number): Promise<{
  nextCopyNumber: number;
  serverNow: string;
  serverNowSql: string | null;
}> {
  await ensureReceiptHistoryTable();
  const res = await window.electronAPI.invoke('db-query', {
    query: `
      SELECT
        ISNULL(MAX(copy_number), 0) AS max_copy,
        GETDATE() AS server_now,
        CONVERT(VARCHAR(23), GETDATE(), 121) AS server_now_sql
      FROM receipt_generations
      WHERE transaction_id = @txId
    `,
    params: [{ name: 'txId', value: transactionId }]
  });

  if (res.success && res.recordset && res.recordset.length > 0) {
    const row = res.recordset[0];
    return {
      nextCopyNumber: Number(row.max_copy || 0) + 1,
      serverNow: formatDateTime(row.server_now),
      serverNowSql: row.server_now_sql || null
    };
  }

  return {
    nextCopyNumber: 1,
    serverNow: formatDateTime(new Date()),
    serverNowSql: null
  };
}

/**
 * Records a confirmed receipt print/generation in receipt_generations and audit_logs.
 */
export async function recordReceiptGeneration(params: {
  transactionId: number;
  receiptNumber: string;
  userId: number;
  username: string;
  paperSize: string;
  studentName?: string;
  amount?: number;
  serverNowSql?: string | null;
}): Promise<{ success: boolean; copyNumber: number; generatedAt?: string; error?: string }> {
  await ensureReceiptHistoryTable();

  const query = params.serverNowSql
    ? `
        DECLARE @nextCopy INT;
        SELECT @nextCopy = ISNULL(MAX(copy_number), 0) + 1
        FROM receipt_generations WITH (UPDLOCK, HOLDLOCK)
        WHERE transaction_id = @txId;

        INSERT INTO receipt_generations (
          transaction_id, receipt_number, generated_by, copy_number, paper_size, event_type, generated_at
        )
        OUTPUT INSERTED.copy_number, INSERTED.generated_at
        VALUES (
          @txId, @receiptNo, @userId, @nextCopy, @paperSize,
          CASE WHEN @nextCopy = 1 THEN 'ORIGINAL' ELSE 'REPRINT' END,
          CONVERT(DATETIME, @generatedAtSql, 121)
        );
      `
    : `
        DECLARE @nextCopy INT;
        SELECT @nextCopy = ISNULL(MAX(copy_number), 0) + 1
        FROM receipt_generations WITH (UPDLOCK, HOLDLOCK)
        WHERE transaction_id = @txId;

        INSERT INTO receipt_generations (
          transaction_id, receipt_number, generated_by, copy_number, paper_size, event_type, generated_at
        )
        OUTPUT INSERTED.copy_number, INSERTED.generated_at
        VALUES (
          @txId, @receiptNo, @userId, @nextCopy, @paperSize,
          CASE WHEN @nextCopy = 1 THEN 'ORIGINAL' ELSE 'REPRINT' END,
          GETDATE()
        );
      `;

  const queryParams: QueryParam[] = [
    { name: 'txId', value: params.transactionId },
    { name: 'receiptNo', value: params.receiptNumber },
    { name: 'userId', value: params.userId },
    { name: 'paperSize', value: params.paperSize }
  ];

  if (params.serverNowSql) {
    queryParams.push({ name: 'generatedAtSql', value: params.serverNowSql });
  }

  const res = await window.electronAPI.invoke('db-query', { query, params: queryParams });

  if (!res.success || !res.recordset || res.recordset.length === 0) {
    return {
      success: false,
      copyNumber: 1,
      error: res.error || 'Failed to save receipt generation history.'
    };
  }

  const inserted = res.recordset[0];
  const copyNumber = Number(inserted.copy_number || 1);
  const action = copyNumber === 1 ? 'PRINT_RECEIPT' : 'REPRINT_RECEIPT';
  const studentInfo = params.studentName ? ` for ${params.studentName}` : '';
  const amountInfo = typeof params.amount === 'number' ? ` (Gh¢ ${params.amount.toFixed(2)})` : '';

  await window.electronAPI.invoke('db-query', {
    query: 'INSERT INTO audit_logs (user_id, action, details) VALUES (@user, @action, @details)',
    params: [
      { name: 'user', value: params.userId },
      { name: 'action', value: action },
      {
        name: 'details',
        value: `Generated Copy #${copyNumber} (${params.paperSize}) of Receipt ${params.receiptNumber}${studentInfo}${amountInfo}`
      }
    ]
  });

  return {
    success: true,
    copyNumber,
    generatedAt: formatDateTime(inserted.generated_at)
  };
}

export function formatDateTime(input: Date | string | null | undefined): string {
  if (!input) return 'N/A';
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return String(input);
  return d
    .toLocaleString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    })
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
}

export function formatDateOnly(input: Date | string | null | undefined): string {
  if (!input) return 'N/A';
  const d = input instanceof Date ? input : new Date(input);
  if (isNaN(d.getTime())) return String(input);
  return d.toLocaleDateString('en-GB');
}

export function escapeHtml(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function amountToWords(numStr: string): string {
  const num = parseFloat(numStr);
  if (isNaN(num) || num < 0) return '';
  if (num === 0) return 'Zero Ghana Cedis Only';

  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const helper = (n: number): string => {
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + ones[n % 10] : '');
    if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' and ' + helper(n % 100) : '');
    if (n < 1000000) return helper(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + helper(n % 1000) : '');
    return helper(Math.floor(n / 1000000)) + ' Million' + (n % 1000000 !== 0 ? ' ' + helper(n % 1000000) : '');
  };

  const cediVal = Math.floor(num);
  const pesewaVal = Math.round((num - cediVal) * 100);

  let cediWords = '';
  if (cediVal > 0) {
    cediWords = helper(cediVal) + (cediVal === 1 ? ' Ghana Cedi' : ' Ghana Cedis');
  }

  let pesewaWords = '';
  if (pesewaVal > 0) {
    pesewaWords = (cediVal > 0 ? ' and ' : '') + helper(pesewaVal) + (pesewaVal === 1 ? ' Pesewa' : ' Pesewas');
  }

  return (cediWords + pesewaWords + ' Only').replace(/\s+/g, ' ').trim();
}

export function generateReceiptHtml(
  data: ReceiptData,
  orgConfig: OrgConfig,
  pageSize: ReceiptPaperSize = 'A4',
  orientation: ReceiptOrientation = 'portrait',
  customFontSize = 10,
  isBold = true
): string {
  const isThermal = pageSize === '80mm' || pageSize === '58mm';
  const copyNum = Math.max(1, data.copyNumber || 1);
  const isReprint = copyNum > 1;
  const isVoided = data.status === 'VOIDED';
  const generatedAtStr = data.generatedAt || formatDateTime(new Date());
  const paymentDateTimeStr = data.paymentDateTime || data.paymentDate;
  const printedByStr = data.printedBy || data.receivedBy;

  const safeOrgName = escapeHtml(orgConfig.org_name);
  const safeLocation = escapeHtml(orgConfig.location);
  const safeTelephone = escapeHtml(orgConfig.telephone);
  const safeSchoolName = escapeHtml(orgConfig.school_name);
  const safeReceiptNo = escapeHtml(data.receiptNo);
  const safeStudentId = escapeHtml(data.studentId);
  const safeStudentName = escapeHtml(data.studentName);
  const safeStudentClass = escapeHtml(data.studentClass);
  const safeTermName = escapeHtml(data.termName);
  const safeYear = escapeHtml(data.year);
  const safeAmountWords = escapeHtml(data.amountWords);
  const safeGuardianPhone = escapeHtml(data.guardianPhone || 'N/A');
  const safePaidBy = escapeHtml(data.paidBy);
  const safeReceivedBy = escapeHtml(data.receivedBy);
  const safePrintedBy = escapeHtml(printedByStr);
  const safePaymentDateTime = escapeHtml(paymentDateTimeStr);
  const safeGeneratedAt = escapeHtml(generatedAtStr);

  const logoMarkupThermal = orgConfig.logo_url
    ? `<img src="${escapeHtml(orgConfig.logo_url)}" style="max-height: 50px; max-width: 60px; object-fit: contain;" />`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width: 34px; height: 34px; color: #000;">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        <path d="M2 12h20M12 2v20" />
      </svg>`;

  const logoMarkupStandard = orgConfig.logo_url
    ? `<img src="${escapeHtml(orgConfig.logo_url)}" style="max-height: 52px; max-width: 62px; object-fit: contain;" />`
    : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width: 44px; height: 44px; color: #000;">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        <path d="M2 12h20M12 2v20" />
      </svg>`;

  let sizeStyle = 'A4 portrait';
  let maxBoxWidth = '185mm';
  let bodyPadding = '12mm 15mm';

  if (pageSize === 'A4') {
    if (orientation === 'landscape') {
      sizeStyle = 'A4 landscape';
      maxBoxWidth = '260mm';
      bodyPadding = '12mm 15mm';
    } else {
      sizeStyle = 'A4 portrait';
      maxBoxWidth = '185mm';
      bodyPadding = '12mm 15mm';
    }
  } else if (pageSize === 'A5') {
    if (orientation === 'landscape') {
      sizeStyle = 'A5 landscape';
      maxBoxWidth = '185mm';
      bodyPadding = '8mm 10mm';
    } else {
      sizeStyle = 'A5 portrait';
      maxBoxWidth = '130mm';
      bodyPadding = '8mm 10mm';
    }
  } else if (pageSize === 'A6') {
    if (orientation === 'landscape') {
      sizeStyle = 'A6 landscape';
      maxBoxWidth = '135mm';
      bodyPadding = '4mm 6mm';
    } else {
      sizeStyle = 'A6 portrait';
      maxBoxWidth = '95mm';
      bodyPadding = '4mm 6mm';
    }
  } else if (pageSize === '80mm') {
    sizeStyle = '80mm 210mm';
  } else if (pageSize === '58mm') {
    sizeStyle = '58mm 190mm';
  }

  if (isThermal) {
    const thermalClass = pageSize === '80mm' ? 'thermal-80' : 'thermal-58';
    const maxThermalWidth = pageSize === '80mm' ? '74mm' : '52mm';
    const copyBannerThermal = isVoided
      ? `<div class="thermal-copy-badge reprint">*** VOIDED TRANSACTION ***</div>`
      : isReprint
      ? `<div class="thermal-copy-badge reprint">DUPLICATE / REPRINT (COPY #${copyNum})</div>`
      : `<div class="thermal-copy-badge original">ORIGINAL RECEIPT (COPY #1)</div>`;

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Receipt ${safeReceiptNo}</title>
        <style>
          @page {
            size: ${sizeStyle};
            margin: 0;
          }
          *, *:before, *:after {
            box-sizing: border-box;
          }
          :root {
            --base-font-size: ${customFontSize}pt;
            --font-weight-normal: ${isBold ? '800' : '500'};
            --font-weight-bold: ${isBold ? '900' : '700'};
            --font-weight-heavy: 900;
          }
          html, body {
            margin: 0;
            padding: 0;
            width: 100%;
          }
          body {
            font-family: 'Courier New', Courier, monospace;
            margin: 0 auto;
            color: #000;
            font-size: calc(var(--base-font-size) * 0.9);
            font-weight: var(--font-weight-normal);
            background-color: #fff;
            box-sizing: border-box;
            display: flex;
            justify-content: center;
            padding: 4mm 2mm;
          }
          .thermal-container {
            width: 100%;
            max-width: ${maxThermalWidth};
            margin: 0 auto;
            box-sizing: border-box;
          }
          .header-logo-centered {
            text-align: center;
            margin-bottom: 6px;
          }
          .thermal-header-text {
            text-align: center;
            margin-bottom: 8px;
          }
          .thermal-header-text h2 {
            font-size: calc(var(--base-font-size) * 1.1);
            font-weight: var(--font-weight-heavy);
            margin: 0;
            color: #000;
            text-transform: uppercase;
          }
          .thermal-header-text p {
            font-size: calc(var(--base-font-size) * 0.85);
            margin: 2px 0 0 0;
            font-weight: var(--font-weight-bold);
            color: #000;
          }
          .thermal-divider {
            border-top: 1.5px dashed #000;
            margin: 6px 0;
          }
          .thermal-title {
            text-align: center;
            font-weight: var(--font-weight-heavy);
            font-size: var(--base-font-size);
            color: #000;
            text-transform: uppercase;
          }
          .thermal-title-sub {
            text-align: center;
            font-size: calc(var(--base-font-size) * 0.9);
            font-weight: var(--font-weight-heavy);
            color: #000;
            margin-top: 2px;
          }
          .thermal-copy-badge {
            text-align: center;
            margin-top: 5px;
            padding: 2px 4px;
            font-size: calc(var(--base-font-size) * 0.78);
            font-weight: var(--font-weight-heavy);
            letter-spacing: 0.4px;
          }
          .thermal-copy-badge.original {
            color: #1e293b;
            border: 1px dashed #64748b;
          }
          .thermal-copy-badge.reprint {
            color: #000;
            border: 1.5px solid #000;
            background: #f1f5f9;
          }
          .thermal-details {
            width: 100%;
            border-collapse: collapse;
            margin: 8px 0;
          }
          .thermal-details td {
            padding: 2.5px 0;
            font-size: calc(var(--base-font-size) * 0.88);
            font-weight: var(--font-weight-normal);
            color: #000;
            vertical-align: top;
          }
          .thermal-58 .thermal-details td {
            font-size: calc(var(--base-font-size) * 0.78);
          }
          .right {
            text-align: right;
          }
          .bold {
            font-weight: var(--font-weight-heavy);
          }
          .thermal-amount-container {
            text-align: center;
            padding: 8px 0;
            margin: 6px 0;
            border: 2px solid #000;
          }
          .thermal-amount-label {
            font-size: calc(var(--base-font-size) * 0.85);
            font-weight: var(--font-weight-bold);
            color: #000;
          }
          .thermal-amount-value {
            font-size: calc(var(--base-font-size) * 1.3);
            font-weight: var(--font-weight-heavy);
            color: #000;
            margin-top: 2px;
          }
          .thermal-58 .thermal-amount-value {
            font-size: calc(var(--base-font-size) * 1.15);
          }
          .thermal-words {
            font-size: calc(var(--base-font-size) * 0.85);
            text-transform: uppercase;
            text-align: center;
            font-weight: var(--font-weight-bold);
            color: #000;
            margin: 6px 0;
            line-height: 1.3;
          }
          .thermal-signature-section {
            margin-top: 22px;
            text-align: center;
          }
          .thermal-sig-line {
            border-top: 1.5px solid #000;
            width: 140px;
            margin: 0 auto;
            padding-top: 4px;
            font-size: calc(var(--base-font-size) * 0.85);
            font-weight: var(--font-weight-bold);
            color: #000;
          }
          .thermal-footer {
            text-align: center;
            font-size: calc(var(--base-font-size) * 0.76);
            font-weight: var(--font-weight-normal);
            color: #000;
            margin-top: 14px;
            line-height: 1.45;
          }
          @media print {
            body {
              padding: 2mm !important;
            }
          }
        </style>
      </head>
      <body>
        <div class="thermal-container ${thermalClass}">
          <div class="header-logo-centered">
            ${logoMarkupThermal}
          </div>
          
          <div class="thermal-header-text">
            <h2>${safeOrgName}</h2>
            <p>${safeLocation}</p>
            <p>${safeTelephone}</p>
          </div>
          
          <div class="thermal-divider"></div>
          
          <div class="thermal-title">${safeSchoolName}</div>
          <div class="thermal-title-sub">FEES COLLECTION RECEIPT</div>
          ${copyBannerThermal}
          
          <div class="thermal-divider"></div>
          
          <table class="thermal-details">
            <tr><td style="width: 42%; font-weight: var(--font-weight-bold);">Receipt No:</td><td class="bold right">${safeReceiptNo}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Paid Date/Time:</td><td class="right bold">${safePaymentDateTime}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Student ID:</td><td class="right bold">${safeStudentId}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Student Name:</td><td class="right bold">${safeStudentName}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Class:</td><td class="right bold">${safeStudentClass}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Term:</td><td class="right bold">${safeTermName}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Academic Year:</td><td class="right bold">${safeYear}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Paid By:</td><td class="right bold">${safePaidBy}</td></tr>
          </table>
          
          <div class="thermal-divider"></div>
          
          <div class="thermal-amount-container">
            <div class="thermal-amount-label">AMOUNT PAID</div>
            <div class="thermal-amount-value">GHC ${data.amount.toFixed(2)}</div>
          </div>
          
          <div class="thermal-words">${safeAmountWords}</div>
          
          <div class="thermal-divider"></div>
          
          <table class="thermal-details">
            <tr><td style="width: 46%; font-weight: var(--font-weight-bold);">Guardian Number:</td><td class="right bold">${safeGuardianPhone}</td></tr>
            <tr><td style="font-weight: var(--font-weight-bold);">Received By:</td><td class="right bold">${safeReceivedBy}</td></tr>
          </table>
          
          <div class="thermal-divider"></div>
          
          <div class="thermal-signature-section">
            <div class="thermal-sig-line">Cashier Signature</div>
          </div>
          
          <div class="thermal-footer">
            Thank you for choosing our Credit Union.<br>
            Receipt Generated: ${safeGeneratedAt}<br>
            Printed By: ${safePrintedBy} (Copy #${copyNum})
          </div>
        </div>
      </body>
      </html>
    `;
  }

  // Standard Layout (A4 / A5 / A6)
  const watermarkText = isVoided
    ? 'VOIDED'
    : isReprint
    ? `DUPLICATE • COPY #${copyNum}`
    : safeOrgName;
  const watermarkColor = isVoided || isReprint
    ? 'rgba(220, 38, 38, 0.14)'
    : 'rgba(148, 163, 184, 0.22)';

  const copyTagHtml = isVoided
    ? `<span class="copy-tag reprint">VOIDED</span>`
    : isReprint
    ? `<span class="copy-tag reprint">REPRINT &bull; COPY #${copyNum}</span>`
    : `<span class="copy-tag original">ORIGINAL &bull; COPY #1</span>`;

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Receipt ${safeReceiptNo}</title>
      <style>
        @page {
          size: ${sizeStyle};
          margin: 0;
        }
        *, *:before, *:after {
          box-sizing: border-box;
        }
        :root {
          --base-font-size: ${customFontSize}pt;
          --font-weight-normal: ${isBold ? '800' : '500'};
          --font-weight-bold: ${isBold ? '900' : '700'};
          --font-weight-heavy: 900;
        }
        html {
          margin: 0;
          padding: 0;
          width: 100%;
          height: 100%;
        }
        body {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          margin: 0 auto;
          padding: ${bodyPadding};
          color: #000;
          font-size: var(--base-font-size);
          font-weight: var(--font-weight-normal);
          box-sizing: border-box;
          background-color: #fff;
          display: flex;
          flex-direction: column;
          justify-content: flex-start;
          align-items: center;
          min-height: 100vh;
        }
        .receipt-box {
          border: 2.5px solid #000;
          border-radius: 4px;
          padding: 14px 18px;
          width: 100%;
          max-width: ${maxBoxWidth};
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          justify-content: flex-start;
          box-sizing: border-box;
          background: #ffffff;
          position: relative;
          overflow: hidden;
        }
        .watermark {
          position: absolute;
          top: 55%;
          left: 50%;
          transform: translate(-50%, -50%) rotate(-15deg);
          font-size: 34pt;
          font-weight: 900;
          color: ${watermarkColor};
          z-index: 0;
          white-space: nowrap;
          pointer-events: none;
          text-transform: uppercase;
        }
        .header-table {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 4px;
          z-index: 1;
          position: relative;
        }
        .header-logo {
          width: 70px;
          vertical-align: middle;
          text-align: center;
        }
        .header-text {
          text-align: center;
          vertical-align: middle;
        }
        .header-text h2 {
          margin: 0;
          font-size: calc(var(--base-font-size) * 1.4);
          font-weight: var(--font-weight-heavy);
          color: #000;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .header-text p {
          margin: 2px 0 0 0;
          font-size: calc(var(--base-font-size) * 0.95);
          font-weight: var(--font-weight-bold);
          color: #000;
        }
        .divider {
          border-top: 2px solid #000;
          margin: 4px 0;
          z-index: 1;
          position: relative;
        }
        .receipt-meta-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          padding: 3px 0 5px 0;
          margin-bottom: 2px;
          border-bottom: 1px dashed #cbd5e1;
          z-index: 1;
          position: relative;
        }
        .receipt-no-pill {
          font-family: 'Consolas', 'Courier New', monospace;
          font-size: calc(var(--base-font-size) * 0.85);
          font-weight: var(--font-weight-heavy);
          color: #1e293b;
          letter-spacing: 0.4px;
        }
        .receipt-no-label {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          font-size: calc(var(--base-font-size) * 0.78);
          font-weight: var(--font-weight-bold);
          color: #475569;
          text-transform: uppercase;
          letter-spacing: 0.3px;
          margin-right: 4px;
        }
        .copy-tag {
          font-size: calc(var(--base-font-size) * 0.72);
          font-weight: var(--font-weight-heavy);
          padding: 1.5px 7px;
          border-radius: 3px;
          letter-spacing: 0.4px;
          text-transform: uppercase;
        }
        .copy-tag.original {
          color: #334155;
          border: 1px solid #94a3b8;
          background-color: #f8fafc;
        }
        .copy-tag.reprint {
          color: #991b1b;
          border: 1.5px solid #dc2626;
          background-color: #fef2f2;
        }
        .receipt-title {
          text-align: center;
          font-size: calc(var(--base-font-size) * 1.15);
          font-weight: var(--font-weight-heavy);
          margin: 4px 0 6px 0;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          color: #000;
          text-decoration: underline;
          z-index: 1;
          position: relative;
        }
        .details-grid {
          width: 100%;
          border-collapse: collapse;
          margin-bottom: 8px;
          z-index: 1;
          position: relative;
        }
        .details-grid td {
          padding: 4px 6px;
          vertical-align: middle;
          font-size: var(--base-font-size);
          color: #000;
          font-weight: var(--font-weight-normal);
        }
        .label {
          font-weight: var(--font-weight-bold);
          color: #000;
          width: 16%;
        }
        .value {
          border-bottom: 2px solid #000;
          color: #000;
          font-weight: var(--font-weight-bold);
        }
        .amount-row {
          background-color: #f8fafc;
          border: 2px solid #000;
          padding: 6px 10px;
          margin-bottom: 8px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          font-size: calc(var(--base-font-size) * 1.15);
          font-weight: var(--font-weight-heavy);
          color: #000;
          z-index: 1;
          position: relative;
        }
        .payment-datetime-tag {
          font-size: calc(var(--base-font-size) * 0.88);
          font-weight: var(--font-weight-heavy);
          color: #000;
          text-align: right;
        }
        .signatures-row {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          margin-top: 14px;
          padding-top: 4px;
          z-index: 1;
          position: relative;
        }
        .sig-box {
          width: 180px;
          text-align: center;
          font-size: calc(var(--base-font-size) * 0.9);
          font-weight: var(--font-weight-bold);
          color: #000;
        }
        .sig-line {
          border-top: 2px solid #000;
          margin-top: 20px;
          padding-top: 4px;
          font-weight: var(--font-weight-bold);
        }
        .stamp-box {
          width: 120px;
          height: 46px;
          border: 2px dashed #0284c7;
          border-radius: 4px;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #0284c7;
          font-size: calc(var(--base-font-size) * 0.9);
          font-weight: var(--font-weight-heavy);
          transform: rotate(-5deg);
          opacity: 0.85;
        }
        .footer {
          font-size: calc(var(--base-font-size) * 0.78);
          color: #334155;
          font-weight: var(--font-weight-bold);
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          border-top: 1.5px dashed #cbd5e1;
          padding-top: 5px;
          margin-top: 10px;
          z-index: 1;
          position: relative;
        }
        @media print {
          @page {
            size: ${sizeStyle};
            margin: 0;
          }
          html, body {
            width: 100% !important;
            height: 100% !important;
            margin: 0 auto !important;
            padding: 0 !important;
            display: flex !important;
            align-items: center !important;
            justify-content: flex-start !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body {
            padding: ${bodyPadding} !important;
          }
          .receipt-box {
            margin: 0 auto !important;
          }
        }
      </style>
    </head>
    <body>
      <div class="receipt-box">
        <div class="watermark">${watermarkText}</div>
        
        <table class="header-table">
          <tr>
            <td class="header-logo">
              ${logoMarkupStandard}
            </td>
            <td class="header-text">
              <h2>${safeOrgName}</h2>
              <p>${safeLocation}</p>
              <p style="font-size: calc(var(--base-font-size) * 0.9); font-weight: var(--font-weight-bold); margin-top: 1px;">${safeTelephone}</p>
            </td>
          </tr>
        </table>
        
        <div class="divider"></div>

        <div class="receipt-meta-bar">
          <div class="receipt-no-pill">
            <span class="receipt-no-label">Receipt No:</span>${safeReceiptNo}
          </div>
          ${copyTagHtml}
        </div>
        
        <div class="receipt-title">${safeSchoolName} School Fee Payment Details</div>
        
        <table class="details-grid">
          <tr>
            <td class="label">Student No.:</td>
            <td class="value" style="width: 35%;">${safeStudentId}</td>
            <td class="label" style="width: 15%;">Term:</td>
            <td class="value">${safeTermName}</td>
          </tr>
          <tr>
            <td class="label">Name:</td>
            <td class="value">${safeStudentName}</td>
            <td class="label">Academic Year:</td>
            <td class="value">${safeYear}</td>
          </tr>
          <tr>
            <td class="label">Class:</td>
            <td class="value" colspan="3">${safeStudentClass}</td>
          </tr>
        </table>
        
        <div class="amount-row">
          <span>Amount (Gh¢): Gh¢ ${data.amount.toFixed(2)}</span>
          <span class="payment-datetime-tag">Payment Date &amp; Time: ${safePaymentDateTime}</span>
        </div>
        
        <table class="details-grid">
          <tr>
            <td class="label" style="width: 18%;">Amount In Words:</td>
            <td class="value" colspan="3" style="text-transform: uppercase;">${safeAmountWords}</td>
          </tr>
          <tr>
            <td class="label">Guardian Number:</td>
            <td class="value" style="width: 32%;">${safeGuardianPhone}</td>
            <td class="label" style="width: 12%;">Paid By:</td>
            <td class="value">${safePaidBy}</td>
          </tr>
        </table>
        
        <div class="signatures-row">
          <div class="stamp-box">
            CREDIT UNION
          </div>
          
          <div style="display: flex; gap: 24px;">
            <div class="sig-box">
              <p style="margin: 0; font-weight: var(--font-weight-heavy); border-bottom: 1.5px dotted #000; height: 18px;">${safeReceivedBy}</p>
              <div class="sig-line" style="margin-top: 6px;">Received By</div>
            </div>
            <div class="sig-box">
              <div class="sig-line">Recipient Sign / Stamp</div>
            </div>
          </div>
        </div>
        
        <div class="footer">
          <span>Thank you for choosing our Credit Union.</span>
          <span>Receipt Generated: ${safeGeneratedAt} &bull; By: ${safePrintedBy}</span>
        </div>
      </div>
    </body>
    </html>
  `;
}
