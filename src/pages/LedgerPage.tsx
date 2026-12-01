import { useEffect, useMemo, useState } from 'react';
import { customersApi, newIdempotencyKey } from '../api';
import { Eye, FileDown, Lock, LockOpen, Plus, Printer, Trash2 } from 'lucide-react';
import { useStore } from '../contexts/StoreContext';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from '../contexts/ToastContext';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { SearchInput } from '../components/ui/SearchInput';
import { BulkPrintBillsButton } from '../components/billing/BulkPrintBills';
import { PaymentReceipt } from '../components/billing/PaymentReceipt';
import { ThermalReceipt } from '../components/billing/ThermalReceipt';
import { formatPKR, formatDateShort, pkDateKey } from '../utils/format';
import { brandedFooter, brandedHeader, escapeHtml, printA4Pdf } from '../utils/exportPdf';
import { matchesSearch } from '../utils/search';
import { printThermalReceipt } from '../utils/printReceipt';
import type { Bill, Customer, Payment } from '../types';

export function LedgerPage() {
  const { state, dispatch } = useStore();
  const { user, hasPermission, isDemo } = useAuth();
  const toast = useToast();
  const { t, lang } = useLanguage();
  const isCustomer = user?.role === 'customer';
  const canDelete = hasPermission('delete');
  const canLock = !isDemo && hasPermission('edit') && hasPermission('customers');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(
    isCustomer ? user?.customerId ?? state.customers[0]?.id ?? null : state.customers[0]?.id ?? null,
  );
  const [paymentModal, setPaymentModal] = useState(false);
  const [viewBill, setViewBill] = useState<Bill | null>(null);
  const [viewPayment, setViewPayment] = useState<{ payment: Payment; balance: number } | null>(null);
  const [payForm, setPayForm] = useState({ amount: 0, type: 'received' as 'received' | 'paid', method: 'cash' as 'cash' | 'bank', notes: '' });
  const [lockFor, setLockFor] = useState<Customer | null>(null);
  const [lockAmount, setLockAmount] = useState('50000');
  const [locking, setLocking] = useState(false);
  const [customerBills, setCustomerBills] = useState<Bill[]>([]);
  const [customerPayments, setCustomerPayments] = useState<Payment[]>([]);
  const [saving, setSaving] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  useEffect(() => {
    if (isCustomer) {
      const ownId = user?.customerId ?? state.customers[0]?.id ?? null;
      setSelectedId(ownId);
    }
  }, [isCustomer, user?.customerId, state.customers]);

  const filteredCustomers = state.customers.filter((c) =>
    matchesSearch(search, c.name, c.nameUrdu, c.phone),
  );

  const selected = state.customers.find((c) => c.id === selectedId);

  const inDateRange = (iso: string) => {
    const key = pkDateKey(iso);
    if (dateFrom && key < dateFrom) return false;
    if (dateTo && key > dateTo) return false;
    return true;
  };

  const visibleBills = useMemo(
    () => customerBills.filter((bill) => inDateRange(bill.createdAt)),
    [customerBills, dateFrom, dateTo],
  );
  const visiblePayments = useMemo(
    () => customerPayments.filter((payment) => inDateRange(payment.createdAt)),
    [customerPayments, dateFrom, dateTo],
  );

  useEffect(() => {
    if (!selectedId) {
      setCustomerBills([]);
      setCustomerPayments([]);
      return;
    }
    let cancelled = false;
    void customersApi
      .ledger(selectedId)
      .then((res) => {
        if (cancelled) return;
        setCustomerBills(
          res.entries.filter((e) => e.kind === 'bill').map((e) => e.data as Bill),
        );
        setCustomerPayments(
          res.entries.filter((e) => e.kind === 'payment').map((e) => e.data as Payment),
        );
      })
      .catch(() => {
        if (cancelled) return;
        setCustomerBills([]);
        setCustomerPayments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, state.customers, state.payments, state.bills]);

  const saveLock = async (customer: Customer, locked: boolean, limit?: number) => {
    setLocking(true);
    try {
      await dispatch({
        type: 'UPDATE_CUSTOMER',
        payload: {
          ...customer,
          creditLocked: locked,
          creditLimit: limit ?? customer.creditLimit,
        },
      });
      setLockFor(null);
    } catch {
      /* toast handled in store */
    } finally {
      setLocking(false);
    }
  };

  const handlePayment = async () => {
    if (!selectedId || payForm.amount <= 0 || saving) return;
    setSaving(true);
    try {
      const previousBalance = selected?.balance ?? 0;
      const created = (await dispatch({
        type: 'ADD_PAYMENT',
        payload: {
          customerId: selectedId,
          amount: payForm.amount,
          type: payForm.type,
          method: payForm.method,
          notes: payForm.notes,
        },
        idempotencyKey: newIdempotencyKey(),
      })) as Payment;
      const remainingBalance =
        previousBalance + (payForm.type === 'received' ? -payForm.amount : payForm.amount);
      setPaymentModal(false);
      setPayForm({ amount: 0, type: 'received', method: 'cash', notes: '' });
      if (created?.id) setViewPayment({ payment: created, balance: remainingBalance });
    } catch {
      /* toast handled in store */
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePayment = async (id: string) => {
    if (!confirm(t('confirmDeletePayment'))) return;
    try {
      await dispatch({ type: 'DELETE_PAYMENT', payload: id });
    } catch {
      /* toast handled in store */
    }
  };

  const handleDeleteBill = async (billNumber: string, id: string) => {
    if (!confirm(`${t('confirmDeleteBill')} (${billNumber})`)) return;
    try {
      await dispatch({ type: 'DELETE_BILL', payload: id });
    } catch {
      /* toast handled in store */
    }
  };

  const exportLedgerPdf = () => {
    if (!selected) return;
    const bills = [...visibleBills].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    const payments = [...visiblePayments].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    if (bills.length === 0 && payments.length === 0) {
      toast.error(t('noBillsToPrint'));
      return;
    }
    const customerName = lang === 'ur' ? selected.nameUrdu || selected.name : selected.name;
    const period =
      dateFrom || dateTo
        ? `${t('fromDate')} ${dateFrom ? formatDateShort(`${dateFrom}T12:00:00`) : '—'} — ${t('toDate')} ${dateTo ? formatDateShort(`${dateTo}T12:00:00`) : '—'}`
        : t('all');
    const shop = t('shopInfo');
    const address = isDemo ? t('demoShopAddress') : t('shopAddress');
    const phone = isDemo ? t('demoShopPhone') : t('shopPhone');
    const itemBrand = (productId: string, saved?: string) =>
      saved || state.products.find((product) => product.id === productId)?.brand || '—';

    const grandSubtotal = bills.reduce((sum, bill) => sum + Number(bill.subtotal), 0);
    const grandDiscount = bills.reduce((sum, bill) => sum + Number(bill.discount), 0);
    const grandTotal = bills.reduce((sum, bill) => sum + Number(bill.total), 0);
    const grandPaid = bills.reduce((sum, bill) => sum + Number(bill.paidAmount), 0);
    const grandDue = grandTotal - grandPaid;
    const itemRows = bills
      .flatMap((bill) =>
        (bill.items || []).map(
          (item, i) => `
            <tr>
              <td>${escapeHtml(bill.billNumber)}</td>
              <td>${escapeHtml(formatDateShort(bill.createdAt))}</td>
              <td>${i + 1}</td>
              <td>${escapeHtml(item.productName)}</td>
              <td>${escapeHtml(itemBrand(item.productId, item.brand))}</td>
              <td class="num">${item.quantity}</td>
              <td class="num">${escapeHtml(formatPKR(item.unitPrice))}</td>
              <td class="num">${escapeHtml(formatPKR(item.total))}</td>
            </tr>`,
        ),
      )
      .join('');
    const invoicesHtml =
      bills.length === 0
        ? ''
        : `
      <table>
        <thead>
          <tr>
            <th>${escapeHtml(t('billNumber'))}</th>
            <th>${escapeHtml(t('date'))}</th>
            <th style="width:6%">#</th>
            <th>${escapeHtml(t('items'))}</th>
            <th>${escapeHtml(t('brand'))}</th>
            <th class="num">${escapeHtml(t('quantity'))}</th>
            <th class="num">${escapeHtml(t('rate'))}</th>
            <th class="num">${escapeHtml(t('total'))}</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
      <div class="invoice-total">
        <span>${escapeHtml(t('subtotal'))}</span>
        <span>${escapeHtml(formatPKR(grandSubtotal))}</span>
      </div>
      ${
        grandDiscount > 0
          ? `<div class="invoice-total"><span>${escapeHtml(t('discount'))}</span><span>-${escapeHtml(formatPKR(grandDiscount))}</span></div>`
          : ''
      }
      <div class="invoice-total">
        <span>${escapeHtml(t('total'))}</span>
        <span>${escapeHtml(formatPKR(grandTotal))}</span>
      </div>
      <div class="invoice-total">
        <span>${escapeHtml(t('paid'))}</span>
        <span>${escapeHtml(formatPKR(grandPaid))}</span>
      </div>
      ${
        grandDue > 0
          ? `<div class="invoice-total"><span>${escapeHtml(t('due'))}</span><span>${escapeHtml(formatPKR(grandDue))}</span></div>`
          : ''
      }
    `;

    const paymentsHtml =
      payments.length === 0
        ? ''
        : `
      <div class="pay-block">
        <h3>${escapeHtml(t('logPayments'))}</h3>
        <table>
          <thead>
            <tr>
              <th>${escapeHtml(t('date'))}</th>
              <th>${escapeHtml(t('type'))}</th>
              <th>${escapeHtml(t('method'))}</th>
              <th class="num">${escapeHtml(t('amount'))}</th>
            </tr>
          </thead>
          <tbody>
            ${payments
              .map(
                (payment) => `
              <tr>
                <td>${escapeHtml(formatDateShort(payment.createdAt))}</td>
                <td>${escapeHtml(payment.type === 'received' ? t('paymentReceived') : t('paymentPaid'))}</td>
                <td>${escapeHtml(payment.method)}</td>
                <td class="num">${escapeHtml(formatPKR(payment.amount))}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    const body = `
      ${brandedHeader(shop, address, phone, t('customerBillsPdf'))}
      <div class="meta-line">${escapeHtml(customerName)}${selected.phone ? ` · ${escapeHtml(selected.phone)}` : ''} · ${escapeHtml(period)}</div>
      ${invoicesHtml}
      ${paymentsHtml}
      <div class="total-box">
        <span>${escapeHtml(t('totalBalance'))}</span>
        <span>${escapeHtml(formatPKR(selected.balance))}</span>
      </div>
      ${brandedFooter()}
    `;
    printA4Pdf(`${customerName} — ${t('customerBillsPdf')}`, body);
  };

  const ledgerDetail = selected ? (
    <>
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2">
              {lang === 'ur' ? selected.nameUrdu : selected.name}
              {selected.creditLocked && <Badge variant="warning">{t('creditLocked')} · {formatPKR(selected.creditLimit)}</Badge>}
            </h2>
            <p className="text-sm text-[var(--color-text-muted)]">{selected.phone} · {selected.city}</p>
          </div>
          <div className="text-end">
            <p className="text-sm text-[var(--color-text-muted)]">{t('balance')}</p>
            <p className={`text-2xl font-bold ${selected.balance > 0 ? 'text-amber-600' : selected.balance < 0 ? 'text-blue-600' : 'text-emerald-600'}`}>
              {formatPKR(Math.abs(selected.balance))}
            </p>
            <Badge variant={selected.balance > 0 ? 'warning' : selected.balance < 0 ? 'info' : 'success'}>
              {selected.balance > 0 ? t('theyOweUs') : selected.balance < 0 ? t('weOweThem') : t('settled')}
            </Badge>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label={t('fromDate')} type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          <Input label={t('toDate')} type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </div>
      </Card>

      <Card title={t('billHistory')}>
        {visibleBills.length === 0 ? (
          <p className="text-[var(--color-text-muted)] text-sm">{t('noResults')}</p>
        ) : (
          <div className="overflow-auto max-h-[min(50vh,420px)] -mx-5 -mb-5">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-[var(--color-surface)]">
                <tr className="border-b border-[var(--color-border)] text-[var(--color-text-muted)]">
                  <th className="text-start px-5 py-2">{t('billNumber')}</th>
                  <th className="text-end px-3 py-2">{t('total')}</th>
                  <th className="text-end px-3 py-2">{t('paid')}</th>
                  <th className="text-end px-3 py-2">{t('due')}</th>
                  <th className="text-end px-5 py-2">{t('date')}</th>
                  <th className="text-end px-5 py-2">{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {visibleBills.map((b) => (
                  <tr key={b.id} className="border-b border-[var(--color-border)] last:border-0">
                    <td className="px-5 py-3 font-medium">{b.billNumber}</td>
                    <td className="px-3 py-3 text-end">{formatPKR(b.total)}</td>
                    <td className="px-3 py-3 text-end">{formatPKR(b.paidAmount)}</td>
                    <td className="px-3 py-3 text-end text-amber-600">{formatPKR(b.total - b.paidAmount)}</td>
                    <td className="px-5 py-3 text-end text-[var(--color-text-muted)]">{formatDateShort(b.createdAt)}</td>
                    <td className="px-5 py-3 text-end">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Eye size={14} />}
                          onClick={() => setViewBill(b)}
                        />
                        {!isCustomer && canDelete && (
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={<Trash2 size={14} />}
                            onClick={() => void handleDeleteBill(b.billNumber, b.id)}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={t('logPayments')}>
        {visiblePayments.length === 0 ? (
          <p className="text-[var(--color-text-muted)] text-sm">{t('noResults')}</p>
        ) : (
          <div className="space-y-2 max-h-[min(40vh,320px)] overflow-y-auto">
            {visiblePayments.map((p) => (
              <div key={p.id} className="flex items-center justify-between p-3 rounded-lg bg-[var(--color-surface-elevated)]">
                <div>
                  <Badge variant={p.type === 'received' ? 'success' : 'info'}>
                    {p.type === 'received' ? t('paymentReceived') : t('paymentPaid')}
                  </Badge>
                  <p className="text-xs text-[var(--color-text-muted)] mt-1">{formatDateShort(p.createdAt)} · {p.method}</p>
                  {p.notes && <p className="text-xs mt-0.5">{p.notes}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold">{formatPKR(p.amount)}</span>
                  {!isCustomer && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Printer size={14} />}
                      onClick={() => setViewPayment({ payment: p, balance: selected.balance })}
                    />
                  )}
                  {!isCustomer && canDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<Trash2 size={14} />}
                      onClick={() => void handleDeletePayment(p.id)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  ) : (
    <Card><p className="text-[var(--color-text-muted)]">{t('selectCustomer')}</p></Card>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">{t('ledger')}</h1>
        {selected && !isCustomer && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<FileDown size={16} />} onClick={exportLedgerPdf}>
              {t('exportPDF')}
            </Button>
            <BulkPrintBillsButton defaultCustomerId={selected.id} />
            <Button icon={<Plus size={16} />} onClick={() => setPaymentModal(true)}>{t('addPayment')}</Button>
          </div>
        )}
      </div>

      {isCustomer ? (
        <div className="space-y-4 max-w-4xl">{ledgerDetail}</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card title={t('customers')}>
            <SearchInput value={search} onChange={setSearch} placeholder={t('search')} className="mb-4" />
            <div className="space-y-2 max-h-[60vh] overflow-y-auto -mx-2">
              {filteredCustomers.map((c) => (
                <div
                  key={c.id}
                  className={`w-full text-start p-3 rounded-lg transition-colors border ${
                    c.creditLocked
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400'
                      : 'border-transparent'
                  } ${
                    selectedId === c.id
                      ? 'ring-2 ring-[var(--color-accent)]/40 shadow-sm'
                      : 'hover:bg-[var(--color-surface-elevated)]'
                  }`}
                >
                  <button type="button" onClick={() => setSelectedId(c.id)} className="w-full text-start">
                    <p className="font-medium flex items-center gap-2">
                      {c.creditLocked && <Lock size={14} className="text-amber-600 shrink-0" />}
                      {lang === 'ur' ? c.nameUrdu : c.name}
                    </p>
                    <div className="flex justify-between items-center mt-1">
                      <span className="text-xs text-[var(--color-text-muted)]">{c.phone}</span>
                      <Badge variant={c.balance > 0 ? 'warning' : c.balance < 0 ? 'info' : 'success'}>
                        {formatPKR(Math.abs(c.balance))}
                      </Badge>
                    </div>
                    {c.creditLocked && (
                      <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
                        {t('creditLocked')} · {formatPKR(c.creditLimit)}
                      </p>
                    )}
                  </button>
                  {canLock && (
                    <div className="mt-2 flex justify-end">
                      <Button
                        size="sm"
                        variant={c.creditLocked ? 'secondary' : 'ghost'}
                        icon={c.creditLocked ? <LockOpen size={14} /> : <Lock size={14} />}
                        onClick={() => {
                          if (c.creditLocked) {
                            void saveLock(c, false);
                            return;
                          }
                          setLockAmount(String(c.creditLimit || 50000));
                          setLockFor(c);
                        }}
                      >
                        {c.creditLocked ? t('unlockUdhaar') : t('lockUdhaar')}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <div className="lg:col-span-2 space-y-4">{ledgerDetail}</div>
        </div>
      )}

      <Modal open={!!lockFor} onClose={() => setLockFor(null)} title={t('lockUdhaar')}>
        {lockFor && (
          <div className="space-y-4">
            <p className="text-sm">{lang === 'ur' ? lockFor.nameUrdu : lockFor.name}</p>
            <Input label={t('creditLimit')} type="number" min={0} value={lockAmount} onChange={(e) => setLockAmount(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setLockFor(null)}>{t('cancel')}</Button>
              <Button
                disabled={locking}
                onClick={() => void saveLock(lockFor, true, Math.max(0, Number(lockAmount) || 0))}
              >
                {locking ? '…' : t('lockUdhaar')}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={paymentModal} onClose={() => setPaymentModal(false)} title={t('addPayment')}>
        <div className="space-y-4">
          <Select
            label={t('type')}
            value={payForm.type}
            onChange={(e) => setPayForm({ ...payForm, type: e.target.value as 'received' | 'paid' })}
            options={[
              { value: 'received', label: t('paymentReceived') },
              { value: 'paid', label: t('paymentPaid') },
            ]}
          />
          <Input label={t('amount')} type="number" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: +e.target.value })} />
          <Select
            label={t('method')}
            value={payForm.method}
            onChange={(e) => setPayForm({ ...payForm, method: e.target.value as 'cash' | 'bank' })}
            options={[{ value: 'cash', label: t('cash') }, { value: 'bank', label: t('bank') }]}
          />
          <Input label={t('notes')} value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPaymentModal(false)}>{t('cancel')}</Button>
            <Button onClick={() => void handlePayment()} disabled={saving || payForm.amount <= 0}>{saving ? '…' : t('save')}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!viewBill} onClose={() => setViewBill(null)} title={viewBill?.billNumber ?? t('viewBill')} size="sm">
        {viewBill && (
          <div className="space-y-4">
            <ThermalReceipt bill={viewBill} />
            <div className="flex justify-end gap-2 no-print">
              <Button variant="secondary" onClick={() => setViewBill(null)}>{t('cancel')}</Button>
              {!isCustomer && (
                <Button icon={<Printer size={16} />} onClick={() => printThermalReceipt()}>{t('printBill')}</Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!viewPayment && !!selected}
        onClose={() => setViewPayment(null)}
        title={t('paymentReceipt')}
        size="sm"
      >
        {viewPayment && selected && (
          <div className="space-y-4">
            <PaymentReceipt
              payment={viewPayment.payment}
              customer={{ ...selected, balance: viewPayment.balance }}
            />
            <div className="flex justify-end gap-2 no-print">
              <Button variant="secondary" onClick={() => setViewPayment(null)}>{t('cancel')}</Button>
              {!isCustomer && (
                <Button icon={<Printer size={16} />} onClick={() => printThermalReceipt()}>
                  {t('printPayment')}
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
