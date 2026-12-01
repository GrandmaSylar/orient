import React, { useState, useEffect } from 'react';
import { 
  Search, User, CreditCard, Printer, Trash2, 
  CheckCircle, Info, RefreshCw, History, RotateCcw, Edit3
} from 'lucide-react';
import {
  DEFAULT_ORG_CONFIG,
  type OrgConfig,
  type ReceiptData,
  amountToWords,
  ensureReceiptHistoryTable,
  formatDateOnly,
  formatDateTime
} from '../utils/receiptUtils';
import { ensureTransactionAdjustmentsTable } from '../utils/transactionAdjustments';
import { ReceiptPreviewModal } from './ReceiptPreviewModal';
import { ReceiptHistoryModal, type ReceiptHistoryTransactionSummary } from './ReceiptHistoryModal';
import { DevTransactionModal, type EditableTransaction } from './DevTransactionModal';

interface Student {
  id: number;
  student_id: string;
  full_name: string;
  grade_class: string;
  guardian_phone: string;
  is_active: boolean;
}

interface Product {
  id: number;
  name: string;
}

interface Term {
  id: number;
  academic_year: string;
  term_name: string;
}

interface Transaction {
  id: number;
  receipt_number: string;
  student_id: number;
  student_name: string;
  student_id_code: string;
  product_id: number;
  product_name: string;
  term_id: number;
  amount: number;
  paid_by: string;
  narration: string;
  student_class_snapshot: string;
  guardian_phone_snapshot: string;
  status: string;
  void_reason: string;
  created_at: string;
  username: string; // teller who created it
  voided_by_username?: string;
  voided_at?: string;
  term_name?: string;
  academic_year?: string;
  print_count?: number;
  adjustment_count?: number;
}

interface TransactionsProps {
  user: { id: number; username: string; role: string };
  showDialog: (
    type: 'success' | 'warning' | 'error' | 'confirm',
    title: string,
    message: string,
    onConfirm?: () => void,
    onCancel?: () => void
  ) => void;
}

export const Transactions: React.FC<TransactionsProps> = ({ user, showDialog }) => {
  const [activeTab, setActiveTab] = useState<'post' | 'history'>('post');
  
  // Posting Form State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchClass, setSearchClass] = useState('ALL');
  const [classes, setClasses] = useState<string[]>([]);
  const [searchResults, setSearchResults] = useState<Student[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  
  const [products, setProducts] = useState<Product[]>([]);
  const [activeTerm, setActiveTerm] = useState<Term | null>(null);
  
  const [amount, setAmount] = useState('');
  const [productId, setProductId] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [narration, setNarration] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // History State
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [dateFilter, setDateFilter] = useState(new Date().toISOString().split('T')[0]);
  const [allDatesFilter, setAllDatesFilter] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  
  // Void Modal State
  const [showVoidModal, setShowVoidModal] = useState(false);
  const [selectedTxForVoid, setSelectedTxForVoid] = useState<Transaction | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // DEV Recovery & Correction Modal State
  const isDev = user.role === 'DEV';
  const [showDevModal, setShowDevModal] = useState(false);
  const [devModalMode, setDevModalMode] = useState<'unvoid' | 'edit' | 'history'>('edit');
  const [selectedTxForDev, setSelectedTxForDev] = useState<EditableTransaction | null>(null);

  // Success Modal, Receipt Preview & Generation History State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [postedTxData, setPostedTxData] = useState<ReceiptData | null>(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [selectedHistoryTx, setSelectedHistoryTx] = useState<ReceiptHistoryTransactionSummary | null>(null);

  const [orgConfig, setOrgConfig] = useState<OrgConfig>(DEFAULT_ORG_CONFIG);

  useEffect(() => {
    fetchActiveProductsAndTerms();
    fetchClasses();
    if (activeTab === 'history') {
      fetchHistory();
    }
  }, [activeTab, dateFilter, allDatesFilter, statusFilter]);

  // Debounced real-time student search trigger
  useEffect(() => {
    if (searchQuery.trim().length > 0) {
      const delayDebounce = setTimeout(() => {
        performDynamicSearch();
      }, 300);
      return () => clearTimeout(delayDebounce);
    } else {
      setSearchResults([]);
      setSelectedStudent(null);
    }
  }, [searchQuery, searchClass]);

  const fetchActiveProductsAndTerms = async () => {
    try {
      const pRes = await window.electronAPI.invoke('db-query', {
        query: 'SELECT id, name FROM products WHERE is_active = 1 ORDER BY name ASC'
      });
      if (pRes.success && pRes.recordset) {
        setProducts(pRes.recordset);
      }

      const tRes = await window.electronAPI.invoke('db-query', {
        query: 'SELECT id, academic_year, term_name FROM academic_terms WHERE is_active = 1'
      });
      if (tRes.success && tRes.recordset && tRes.recordset.length > 0) {
        setActiveTerm(tRes.recordset[0]);
      }

      const orgRes = await window.electronAPI.invoke('db-query', {
        query: 'SELECT org_name, location, telephone, school_name, logo_url FROM org_config WHERE id = 1'
      });
      if (orgRes.success && orgRes.recordset && orgRes.recordset.length > 0) {
        setOrgConfig(orgRes.recordset[0]);
      }
    } catch (err) {
      console.error('Error fetching products/terms/org', err);
    }
  };

  const fetchClasses = async () => {
    try {
      const res = await window.electronAPI.invoke('db-query', {
        query: 'SELECT DISTINCT grade_class FROM students WHERE is_active = 1'
      });
      if (res.success && res.recordset) {
        setClasses(res.recordset.map((r: any) => r.grade_class.toUpperCase()));
      }
    } catch (err) {
      console.error('Error loading classes', err);
    }
  };

  const fetchHistory = async () => {
    setHistoryLoading(true);
    try {
      await Promise.all([ensureReceiptHistoryTable(), ensureTransactionAdjustmentsTable()]);
      let query = `
        SELECT TOP 200
               t.id, t.receipt_number, t.student_id, t.product_id, t.term_id,
               t.amount, t.paid_by, t.narration, 
               t.student_class_snapshot, t.guardian_phone_snapshot, t.status, t.void_reason,
               t.created_at, t.voided_at, s.full_name as student_name, s.student_id as student_id_code,
               p.name as product_name, u.username, uv.username as voided_by_username,
               atm.term_name, atm.academic_year,
               ISNULL(rg.print_count, 0) as print_count,
               ISNULL(adj.adjustment_count, 0) as adjustment_count
        FROM transactions t
        JOIN students s ON t.student_id = s.id
        JOIN products p ON t.product_id = p.id
        JOIN academic_terms atm ON t.term_id = atm.id
        JOIN users u ON t.created_by = u.id
        LEFT JOIN users uv ON t.voided_by = uv.id
        LEFT JOIN (
          SELECT transaction_id, COUNT(*) AS print_count
          FROM receipt_generations
          GROUP BY transaction_id
        ) rg ON t.id = rg.transaction_id
        LEFT JOIN (
          SELECT transaction_id, COUNT(*) AS adjustment_count
          FROM transaction_adjustments
          GROUP BY transaction_id
        ) adj ON t.id = adj.transaction_id
        WHERE 1=1
      `;
      
      const params: any[] = [];

      if (!allDatesFilter) {
        query += ' AND CAST(t.created_at AS DATE) = @date';
        params.push({ name: 'date', value: dateFilter });
      }
      
      if (statusFilter !== 'ALL') {
        query += ' AND t.status = @status';
        params.push({ name: 'status', value: statusFilter });
      }
      
      query += ' ORDER BY t.created_at DESC';

      const res = await window.electronAPI.invoke('db-query', { query, params });
      if (res.success && res.recordset) {
        setTransactions(res.recordset);
      }
    } catch (err) {
      console.error('Error reading transactions history', err);
    } finally {
      setHistoryLoading(false);
    }
  };

  const performDynamicSearch = async () => {
    if (!searchQuery.trim()) return;
    try {
      let query = `
        SELECT id, student_id, full_name, grade_class, guardian_phone, is_active 
        FROM students 
        WHERE (full_name LIKE @search OR student_id LIKE @search) AND is_active = 1
      `;
      const params: any[] = [{ name: 'search', value: `%${searchQuery}%` }];

      if (searchClass !== 'ALL') {
        query += ' AND grade_class = @class';
        params.push({ name: 'class', value: searchClass });
      }

      const res = await window.electronAPI.invoke('db-query', { query, params });
      if (res.success && res.recordset) {
        setSearchResults(res.recordset);
      }
    } catch (err) {
      console.error('Student dynamic search failed', err);
    }
  };

  const handlePostTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || !activeTerm) return;
    setError(null);

    const amtFloat = parseFloat(amount);
    if (isNaN(amtFloat) || amtFloat <= 0) {
      setError('Amount must be a positive number.');
      return;
    }

    const confirmMsg = `Are you sure you want to post a deposit of Gh¢ ${amtFloat.toFixed(2)} for ${selectedStudent.full_name}?`;

    showDialog('confirm', 'Confirm Transaction', confirmMsg, async () => {
      setPosting(true);
      try {
        const dateCode = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const uniqueSuffix = Math.floor(1000 + Math.random() * 9000);
        const receiptNo = `REC-${dateCode}-${uniqueSuffix}`;

        const res = await window.electronAPI.invoke('db-query', {
          query: `
            INSERT INTO transactions (
              receipt_number, student_id, product_id, term_id, amount, paid_by, narration,
              student_class_snapshot, guardian_phone_snapshot, status, created_by
            )
            OUTPUT INSERTED.id, INSERTED.created_at
            VALUES (
              @receipt, @student, @product, @term, @amount, @paid_by, @narration,
              @class, @phone, 'POSTED', @user
            )
          `,
          params: [
            { name: 'receipt', value: receiptNo },
            { name: 'student', value: selectedStudent.id },
            { name: 'product', value: parseInt(productId) },
            { name: 'term', value: activeTerm.id },
            { name: 'amount', value: amtFloat },
            { name: 'paid_by', value: paidBy },
            { name: 'narration', value: narration || 'Deposit' },
            { name: 'class', value: selectedStudent.grade_class },
            { name: 'phone', value: selectedStudent.guardian_phone },
            { name: 'user', value: user.id }
          ]
        });

        if (res.success) {
          const insertedRow = res.recordset?.[0];
          const insertedId = insertedRow?.id || 0;
          const insertedCreatedAt = insertedRow?.created_at || new Date().toISOString();

          await window.electronAPI.invoke('db-query', {
            query: 'INSERT INTO audit_logs (user_id, action, details) VALUES (@user, \'POST_TRANSACTION\', @details)',
            params: [
              { name: 'user', value: user.id },
              { name: 'details', value: `Receipt ${receiptNo} for student ${selectedStudent.full_name} amount Gh¢ ${amtFloat}` }
            ]
          });

          // Set data for the print preview & success modal instead of auto-printing
          setPostedTxData({
            transactionId: insertedId,
            receiptNo,
            studentName: selectedStudent.full_name,
            studentId: selectedStudent.student_id,
            studentClass: selectedStudent.grade_class,
            termName: activeTerm.term_name,
            year: activeTerm.academic_year,
            amount: amtFloat,
            amountWords: amountToWords(amount),
            paymentDate: formatDateOnly(insertedCreatedAt),
            paymentDateTime: formatDateTime(insertedCreatedAt),
            paymentRawAt: insertedCreatedAt,
            guardianPhone: selectedStudent.guardian_phone,
            paidBy,
            receivedBy: user.username,
            printedBy: user.username,
            copyNumber: 1,
            status: 'POSTED'
          });

          setShowSuccessModal(true);
        } else {
          setError(res.error || 'Failed to post transaction.');
        }
      } catch (err: any) {
        setError(err.message || 'Error occurred during transaction posting.');
      } finally {
        setPosting(false);
      }
    });
  };

  const handleOpenVoid = (tx: Transaction) => {
    setSelectedTxForVoid(tx);
    setVoidReason('');
    setShowVoidModal(true);
  };

  const handleConfirmVoid = async () => {
    if (!selectedTxForVoid || !voidReason.trim()) return;
    setVoiding(true);

    try {
      const res = await window.electronAPI.invoke('db-query', {
        query: `
          UPDATE transactions 
          SET status = 'VOIDED', void_reason = @reason, voided_by = @user, voided_at = GETDATE()
          WHERE id = @id
        `,
        params: [
          { name: 'id', value: selectedTxForVoid.id },
          { name: 'reason', value: voidReason },
          { name: 'user', value: user.id }
        ]
      });

      if (res.success) {
        await window.electronAPI.invoke('db-query', {
          query: 'INSERT INTO audit_logs (user_id, action, details) VALUES (@user, \'VOID_TRANSACTION\', @details)',
          params: [
            { name: 'user', value: user.id },
            { name: 'details', value: `Voided Receipt ${selectedTxForVoid.receipt_number}. Reason: ${voidReason}` }
          ]
        });

        setShowVoidModal(false);
        fetchHistory();
        showDialog('success', 'Transaction Voided', `Receipt ${selectedTxForVoid.receipt_number} has been voided.`);
      } else {
        showDialog('error', 'Database Error', res.error || 'Failed to void transaction.');
      }
    } catch (err: any) {
      showDialog('error', 'System Error', err.message || 'Error voiding transaction.');
    } finally {
      setVoiding(false);
    }
  };

  const canVoid = (tx: Transaction) => {
    if (tx.status === 'VOIDED') return false;
    if (user.role === 'ADMIN' || user.role === 'SUPERVISOR' || isDev) return true;
    
    const today = new Date().toISOString().split('T')[0];
    const txDate = new Date(tx.created_at).toISOString().split('T')[0];
    return txDate === today && tx.username === user.username;
  };

  const openDevModal = (tx: Transaction, mode: 'unvoid' | 'edit' | 'history') => {
    setSelectedTxForDev(tx);
    setDevModalMode(mode);
    setShowDevModal(true);
  };

  const filteredTransactions = transactions.filter((tx) => {
    if (!historySearch.trim()) return true;
    const q = historySearch.toLowerCase();
    return (
      tx.receipt_number.toLowerCase().includes(q) ||
      tx.student_name.toLowerCase().includes(q) ||
      tx.student_id_code.toLowerCase().includes(q) ||
      tx.paid_by.toLowerCase().includes(q)
    );
  });

  const openPreviewForTx = (tx: Transaction) => {
    setPostedTxData({
      transactionId: tx.id,
      receiptNo: tx.receipt_number,
      studentName: tx.student_name,
      studentId: tx.student_id_code,
      studentClass: tx.student_class_snapshot,
      termName: tx.term_name || 'Reprint',
      year: tx.academic_year || 'Original',
      amount: tx.amount,
      amountWords: amountToWords(tx.amount.toString()),
      paymentDate: formatDateOnly(tx.created_at),
      paymentDateTime: formatDateTime(tx.created_at),
      paymentRawAt: tx.created_at,
      guardianPhone: tx.guardian_phone_snapshot,
      paidBy: tx.paid_by,
      receivedBy: tx.username,
      printedBy: user.username,
      copyNumber: (tx.print_count ?? 0) + 1,
      status: tx.status
    });
    setShowPreviewModal(true);
  };

  const openHistoryForTx = (tx: Transaction) => {
    setSelectedHistoryTx({
      id: tx.id,
      receipt_number: tx.receipt_number,
      student_name: tx.student_name,
      student_id_code: tx.student_id_code,
      amount: tx.amount,
      created_at: tx.created_at,
      cashier_username: tx.username,
      status: tx.status
    });
    setShowHistoryModal(true);
  };

  return (
    <div className="animate-fade-in" style={{ width: '100%' }}>
      <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', marginBottom: '24px' }}>
        <button
          onClick={() => setActiveTab('post')}
          style={{
            padding: '12px 20px',
            backgroundColor: 'transparent',
            border: 'none',
            borderBottom: activeTab === 'post' ? '2px solid var(--accent-primary)' : 'none',
            color: activeTab === 'post' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontWeight: 650,
            cursor: 'pointer'
          }}
        >
          Post Deposit Transaction
        </button>
        <button
          onClick={() => setActiveTab('history')}
          style={{
            padding: '12px 20px',
            backgroundColor: 'transparent',
            border: 'none',
            borderBottom: activeTab === 'history' ? '2px solid var(--accent-primary)' : 'none',
            color: activeTab === 'history' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontWeight: 650,
            cursor: 'pointer'
          }}
        >
          Transaction History & Voids
        </button>
      </div>

      {activeTab === 'post' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '24px', alignItems: 'start' }}>
          <div className="panel" style={{ padding: '28px' }}>
            <h3 style={{ fontSize: '1.2rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CreditCard size={18} /> New Deposit Form
            </h3>

            {activeTerm ? (
              <div style={{
                padding: '8px 12px',
                backgroundColor: 'var(--accent-primary-light)',
                color: 'var(--accent-primary-hover)',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                marginBottom: '20px'
              }}>
                Active Term: {activeTerm.term_name} ({activeTerm.academic_year})
              </div>
            ) : (
              <div style={{
                padding: '8px 12px',
                backgroundColor: 'var(--accent-danger-light)',
                color: 'var(--accent-danger)',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderRadius: 'var(--radius-sm)',
                marginBottom: '20px'
              }}>
                Warning: No active academic term defined. Admin must configure this in Onboarding first.
              </div>
            )}

            <form onSubmit={handlePostTransaction} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="form-group" style={{ position: 'relative' }}>
                <label className="form-label">Search & Select Student</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Type student name or ID..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{ flexGrow: 2 }}
                  />
                  <select
                    className="form-control"
                    value={searchClass}
                    onChange={(e) => setSearchClass(e.target.value)}
                    style={{ width: '140px' }}
                  >
                    <option value="ALL">All Classes</option>
                    {classes.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>

                {searchResults.length > 0 && !selectedStudent && (
                  <div style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    right: 0,
                    zIndex: 99,
                    border: '1px solid var(--accent-primary)',
                    borderRadius: 'var(--radius-sm)',
                    maxHeight: '200px',
                    overflowY: 'auto',
                    backgroundColor: '#f1f5f9',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                    marginTop: '4px'
                  }}>
                    {searchResults.map(s => (
                      <div
                        key={s.id}
                        onClick={() => { setSelectedStudent(s); setPaidBy(s.full_name); }}
                        style={{
                          padding: '12px 16px',
                          cursor: 'pointer',
                          borderBottom: '1px solid var(--border-color)',
                          fontSize: '0.9rem',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          transition: 'background-color var(--transition-fast)'
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#ffffff';
                          e.currentTarget.style.borderLeft = '3px solid var(--accent-primary)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = 'transparent';
                          e.currentTarget.style.borderLeft = 'none';
                        }}
                      >
                        <div>
                          <strong style={{ color: 'var(--text-primary)' }}>{s.full_name}</strong>
                          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginLeft: '8px' }}>({s.grade_class})</span>
                        </div>
                        <span style={{ fontFamily: 'monospace', fontSize: '0.8rem', color: 'var(--accent-primary)', fontWeight: 700, backgroundColor: '#ffffff', border: '1px solid var(--border-color)', padding: '2px 6px', borderRadius: '4px' }}>
                          ID: {s.student_id}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="form-label">Payment Date (Today)</label>
                <input
                  type="text"
                  className="form-control"
                  value={new Date().toLocaleDateString('en-GB')}
                  disabled
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '16px' }}>
                <div className="form-group">
                  <label className="form-label">Deposit Amount (Gh¢)</label>
                  <input
                    type="number"
                    step="0.01"
                    className="form-control"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    required
                    disabled={!selectedStudent}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Fee Product</label>
                  <select
                    className="form-control"
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    required
                    disabled={!selectedStudent}
                  >
                    <option value="">-- Select Product --</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {amount && (
                <div style={{
                  fontSize: '0.85rem',
                  fontStyle: 'italic',
                  color: 'var(--text-secondary)',
                  textAlign: 'left',
                  marginTop: '-8px'
                }}>
                  <strong>Words:</strong> {amountToWords(amount)}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">Paid By (Depositor)</label>
                <input
                  type="text"
                  className="form-control"
                  value={paidBy}
                  onChange={(e) => setPaidBy(e.target.value)}
                  required
                  placeholder="Person physically handing over money"
                  disabled={!selectedStudent}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Narration / Memo</label>
                <input
                  type="text"
                  className="form-control"
                  value={narration}
                  onChange={(e) => setNarration(e.target.value)}
                  placeholder="e.g. Balance payment for first term"
                  disabled={!selectedStudent}
                />
              </div>

              {error && (
                <div style={{ padding: '12px', color: 'var(--accent-danger)', backgroundColor: 'var(--accent-danger-light)', borderRadius: 'var(--radius-sm)', fontSize: '0.9rem', textAlign: 'left' }}>
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary"
                disabled={posting || !selectedStudent || !activeTerm}
                style={{ marginTop: '8px', padding: '12px' }}
              >
                {posting ? 'Posting deposit...' : 'Submit'}
              </button>
            </form>
          </div>

          <div className="panel" style={{ minHeight: '380px' }}>
            <h3 style={{ fontSize: '1.2rem', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <User size={18} /> Selected Student Profile
            </h3>

            {selectedStudent ? (
              <div className="animate-scale-in" style={{ textAlign: 'left' }}>
                <div style={{ padding: '16px', backgroundColor: 'var(--bg-primary)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', marginBottom: '16px' }}>
                  <h4 style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '4px' }}>
                    {selectedStudent.full_name}
                  </h4>
                  <p style={{ fontFamily: 'monospace', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                    ID: {selectedStudent.student_id}
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.95rem' }}>
                  <div>
                    <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>CLASS:</span>
                    <strong style={{ marginLeft: '8px', color: 'var(--text-primary)' }}>{selectedStudent.grade_class}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>GUARDIAN PHONE:</span>
                    <strong style={{ marginLeft: '8px', color: 'var(--text-primary)' }}>{selectedStudent.guardian_phone}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--text-tertiary)', fontWeight: 600 }}>STATUS:</span>
                    <span style={{
                      marginLeft: '8px',
                      display: 'inline-flex',
                      padding: '2px 8px',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      borderRadius: '4px',
                      backgroundColor: 'var(--accent-success-light)',
                      color: 'var(--accent-success-hover)'
                    }}>
                      Active / Eligible
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div style={{
                height: '220px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-tertiary)',
                border: '1px dashed var(--border-color)',
                borderRadius: 'var(--radius-sm)'
              }}>
                <Search size={32} style={{ marginBottom: '12px' }} />
                <p style={{ fontSize: '0.95rem', maxWidth: '240px', margin: '0 auto' }}>
                  Search for a student using the input form to display details here.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'history' && (
        <div className="panel" style={{ padding: '0', overflow: 'hidden' }}>
          <div style={{
            padding: '16px 24px',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            backgroundColor: 'var(--bg-primary)'
          }}>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  className="form-control"
                  placeholder="Search receipt, student, depositor..."
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  style={{ width: '230px', paddingLeft: '32px' }}
                />
                <Search
                  size={14}
                  style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span className="form-label" style={{ marginBottom: 0 }}>Date:</span>
                <input
                  type="date"
                  className="form-control"
                  value={dateFilter}
                  disabled={allDatesFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  style={{ width: '160px', opacity: allDatesFilter ? 0.5 : 1 }}
                />
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={allDatesFilter}
                    onChange={(e) => setAllDatesFilter(e.target.checked)}
                    style={{ cursor: 'pointer' }}
                  />
                  All Dates
                </label>
              </div>
              
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span className="form-label" style={{ marginBottom: 0 }}>Status:</span>
                <select
                  className="form-control"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  style={{ width: '130px' }}
                >
                  <option value="ALL">All Statuses</option>
                  <option value="POSTED">POSTED</option>
                  <option value="VOIDED">VOIDED</option>
                </select>
              </div>
            </div>
            
            <button 
              className="btn btn-secondary btn-sm"
              onClick={fetchHistory}
              style={{ padding: '8px 12px' }}
            >
              <RefreshCw size={14} /> Refresh Logs
            </button>
          </div>

          {historyLoading ? (
            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="skeleton skeleton-row" />
              <div className="skeleton skeleton-row" />
              <div className="skeleton skeleton-row" />
            </div>
          ) : filteredTransactions.length === 0 ? (
            <div style={{ padding: '60px 40px', textAlign: 'center', color: 'var(--text-secondary)' }}>
              <Info size={40} style={{ color: 'var(--text-tertiary)', marginBottom: '12px' }} />
              <h3>No Matching Transactions</h3>
              <p>Try changing the date filter, enabling &ldquo;All Dates&rdquo;, or clearing your search query.</p>
            </div>
          ) : (
            <div className="table-container" style={{ border: 'none' }}>
              <table className="custom-table" style={{ fontSize: '0.9rem' }}>
                <thead>
                  <tr>
                    <th>Receipt No / Payment Time</th>
                    <th>Student Name</th>
                    <th>Class</th>
                    <th>Product</th>
                    <th>Paid By</th>
                    <th>Amount</th>
                    <th>Cashier</th>
                    <th>Prints</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((tx) => {
                    const printCount = tx.print_count ?? 0;
                    const isReprinted = printCount > 1;
                    const adjCount = tx.adjustment_count ?? 0;
                    return (
                      <tr key={tx.id} style={{ opacity: tx.status === 'VOIDED' ? 0.72 : 1 }}>
                        <td>
                          <div style={{ fontFamily: 'monospace', fontWeight: 'bold' }}>{tx.receipt_number}</div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                            {formatDateTime(tx.created_at)}
                          </div>
                        </td>
                        <td>
                          <strong>{tx.student_name}</strong>
                          <br />
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontFamily: 'monospace' }}>
                            {tx.student_id_code}
                          </span>
                        </td>
                        <td>{tx.student_class_snapshot}</td>
                        <td>{tx.product_name}</td>
                        <td>{tx.paid_by}</td>
                        <td style={{ fontWeight: 650 }}>Gh¢ {tx.amount.toFixed(2)}</td>
                        <td>{tx.username}</td>
                        <td>
                          <button
                            type="button"
                            onClick={() => openHistoryForTx(tx)}
                            title="View Receipt Generation History"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 8px',
                              fontSize: '0.74rem',
                              fontWeight: 700,
                              borderRadius: '4px',
                              border: isReprinted ? '1px solid #f59e0b' : '1px solid var(--border-color)',
                              backgroundColor: isReprinted ? '#fef3c7' : printCount === 1 ? 'var(--bg-secondary)' : 'transparent',
                              color: isReprinted ? '#92400e' : 'var(--text-secondary)',
                              cursor: 'pointer'
                            }}
                          >
                            <History size={12} /> {printCount}
                          </button>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', alignItems: 'flex-start' }}>
                            <span style={{
                              display: 'inline-flex',
                              padding: '2px 6px',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              borderRadius: '4px',
                              backgroundColor: tx.status === 'POSTED' ? 'var(--accent-success-light)' : 'var(--accent-danger-light)',
                              color: tx.status === 'POSTED' ? 'var(--accent-success-hover)' : 'var(--accent-danger)'
                            }}>
                              {tx.status}
                            </span>
                            {adjCount > 0 && (
                              <span
                                onClick={() => isDev && openDevModal(tx, 'history')}
                                title={isDev ? 'View DEV Adjustment Log' : `Adjusted ${adjCount} time(s) by DEV`}
                                style={{
                                  display: 'inline-flex',
                                  padding: '1px 5px',
                                  fontSize: '0.66rem',
                                  fontWeight: 700,
                                  borderRadius: '3px',
                                  backgroundColor: '#ede9fe',
                                  color: '#5b21b6',
                                  cursor: isDev ? 'pointer' : 'default'
                                }}
                              >
                                ADJUSTED ({adjCount})
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => openHistoryForTx(tx)}
                              title="Receipt Generation History"
                              style={{ padding: '6px 8px' }}
                            >
                              <History size={14} />
                            </button>

                            <button
                              className="btn btn-secondary btn-sm"
                              disabled={tx.status === 'VOIDED'}
                              onClick={() => openPreviewForTx(tx)}
                              title={tx.status === 'VOIDED' ? 'Voided transactions cannot be printed' : 'Print / Reprint Receipt'}
                              style={{ padding: '6px 8px' }}
                            >
                              <Printer size={14} />
                            </button>

                            {isDev && (
                              <button
                                className="btn btn-secondary btn-sm"
                                onClick={() => openDevModal(tx, 'edit')}
                                title="DEV: Correct / Edit Transaction"
                                style={{ padding: '6px 8px', color: '#6d28d9', borderColor: '#ddd6fe', backgroundColor: '#f5f3ff' }}
                              >
                                <Edit3 size={14} />
                              </button>
                            )}

                            {isDev && tx.status === 'VOIDED' && (
                              <button
                                className="btn btn-secondary btn-sm"
                                onClick={() => openDevModal(tx, 'unvoid')}
                                title="DEV: Undo Void (Restore to POSTED)"
                                style={{ padding: '6px 8px', color: '#059669', borderColor: '#a7f3d0', backgroundColor: '#ecfdf5' }}
                              >
                                <RotateCcw size={14} />
                              </button>
                            )}
                            
                            {canVoid(tx) && (
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={() => handleOpenVoid(tx)}
                                title="Void Transaction"
                                style={{ padding: '6px 8px' }}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* VOID CONFIRMATION MODAL */}
      {showVoidModal && selectedTxForVoid && (
        <div className="modal-overlay">
          <div className="modal-content animate-scale-in">
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: '1.25rem', color: 'var(--accent-danger)' }}>Void Posted Transaction</h3>
              <button className="btn btn-secondary" onClick={() => setShowVoidModal(false)} style={{ padding: '4px 8px' }}>✕</button>
            </div>
            
            <div style={{ padding: '24px' }}>
              <p style={{ fontSize: '0.95rem', marginBottom: '16px' }}>
                You are about to void receipt <strong>{selectedTxForVoid.receipt_number}</strong> for student <strong>{selectedTxForVoid.student_name}</strong> (Gh¢ {selectedTxForVoid.amount.toFixed(2)}). 
              </p>
              
              <div className="form-group">
                <label className="form-label">Reason for Voiding</label>
                <input 
                  type="text" 
                  className="form-control" 
                  value={voidReason} 
                  onChange={(e) => setVoidReason(e.target.value)} 
                  required 
                  placeholder="e.g. Wrong student selected / wrong amount typed"
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '16px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowVoidModal(false)}>Cancel</button>
                <button 
                  type="button" 
                  className="btn btn-danger" 
                  disabled={voiding || !voidReason.trim()}
                  onClick={handleConfirmVoid}
                >
                  {voiding ? 'Voiding...' : 'Confirm Void'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TRANSACTION SUCCESS / RECEIPT GENERATOR PREVIEW MODAL */}
      {showSuccessModal && postedTxData && (
        <div className="modal-overlay" style={{ zIndex: 10200 }}>
          <div className="modal-content animate-scale-in" style={{ maxWidth: '440px', padding: '28px', textAlign: 'center' }}>
            <div style={{
              display: 'inline-flex',
              padding: '14px',
              borderRadius: '50%',
              backgroundColor: 'var(--accent-success-light)',
              color: 'var(--accent-success-hover)',
              marginBottom: '16px'
            }}>
              <CheckCircle size={36} />
            </div>

            <h3 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '8px' }}>Transaction Saved</h3>
            
            <p style={{ fontSize: '0.92rem', color: 'var(--text-secondary)', lineHeight: 1.45, marginBottom: '24px' }}>
              The deposit of <strong>Gh¢ {postedTxData.amount.toFixed(2)}</strong> for student <strong>{postedTxData.studentName}</strong> has been successfully recorded.
              <br />
              <span style={{ fontSize: '0.82rem', color: 'var(--text-tertiary)', fontFamily: 'monospace' }}>Receipt: {postedTxData.receiptNo}</span>
            </p>

            <div style={{ display: 'flex', gap: '12px', width: '100%' }}>
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => {
                  setShowSuccessModal(false);
                  setPostedTxData(null);
                  // Reset form fields
                  setSelectedStudent(null);
                  setSearchResults([]);
                  setAmount('');
                  setProductId('');
                  setPaidBy('');
                  setNarration('');
                }}
                style={{ flex: 1, padding: '10px' }}
              >
                Close
              </button>
              
              <button 
                type="button" 
                className="btn btn-primary" 
                onClick={() => setShowPreviewModal(true)}
                style={{ flex: 1, padding: '10px', display: 'inline-flex', gap: '6px', justifyContent: 'center', alignItems: 'center' }}
              >
                <Printer size={16} /> View Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECEIPT PREVIEW MODAL */}
      <ReceiptPreviewModal
        isOpen={showPreviewModal}
        onClose={() => setShowPreviewModal(false)}
        receiptData={postedTxData}
        orgConfig={orgConfig}
        currentUser={user}
        boldToggleId="receipt-bold-toggle"
        onPrintRecorded={(txId, totalPrints) => {
          setTransactions((prev) =>
            prev.map((item) => (item.id === txId ? { ...item, print_count: totalPrints } : item))
          );
        }}
        onViewHistory={() => {
          if (!postedTxData) return;
          setSelectedHistoryTx({
            id: postedTxData.transactionId,
            receipt_number: postedTxData.receiptNo,
            student_name: postedTxData.studentName,
            student_id_code: postedTxData.studentId,
            amount: postedTxData.amount,
            created_at: postedTxData.paymentRawAt || postedTxData.paymentDateTime,
            cashier_username: postedTxData.receivedBy,
            status: postedTxData.status
          });
          setShowHistoryModal(true);
        }}
      />

      {/* RECEIPT GENERATION HISTORY MODAL */}
      <ReceiptHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        transaction={selectedHistoryTx}
        onOpenPrintPreview={() => {
          if (!selectedHistoryTx) return;
          const matchingTx = transactions.find((t) => t.id === selectedHistoryTx.id);
          if (matchingTx) {
            openPreviewForTx(matchingTx);
          } else if (postedTxData && postedTxData.transactionId === selectedHistoryTx.id) {
            setShowPreviewModal(true);
          }
        }}
      />

      {/* DEV RECOVERY & CORRECTION MODAL */}
      <DevTransactionModal
        isOpen={showDevModal}
        mode={devModalMode}
        transaction={selectedTxForDev}
        currentUser={user}
        onClose={() => setShowDevModal(false)}
        onCompleted={(title, message) => {
          setShowDevModal(false);
          fetchHistory();
          showDialog('success', title, message);
        }}
      />
    </div>
  );
};
