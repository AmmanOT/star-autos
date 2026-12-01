import { useEffect, useMemo, useState } from 'react';
import { billsApi, newIdempotencyKey } from '../api';
import { Trash2, Printer, MessageCircle, ShoppingCart } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useStore } from '../contexts/StoreContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useBillingDraft } from '../contexts/BillingDraftContext';
import { useToast } from '../contexts/ToastContext';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { SearchInput } from '../components/ui/SearchInput';
import { Modal } from '../components/ui/Modal';
import { ThermalReceipt } from '../components/billing/ThermalReceipt';
import { BillRecordsPanel } from '../components/billing/BillRecordsPanel';
import { QtyStepper } from '../components/billing/QtyStepper';
import { CustomerFormModal } from '../components/customers/CustomerFormModal';
import { formatDateShort, formatPKR, whatsappBillLink, buildBillWhatsAppText } from '../utils/format';
import { productMatchesSearch } from '../utils/search';
import { printThermalReceipt } from '../utils/printReceipt';
import type { Bill, Customer } from '../types';

type Tab = 'new' | 'records';
const ADD_NEW_CUSTOMER = '__add_new__';

type PriceHistoryRow = {
  billNumber: string;
  soldOn: string;
  customerName: string | null;
  quantity: number;
  unitPrice: number;
};

export function BillingPage() {
  const { isDemo } = useAuth();
  const { state, dispatch } = useStore();
  const { t, lang } = useLanguage();
  const toast = useToast();
  const {
    cart,
    customerId,
    discount,
    paidAmount,
    paymentMethod,
    notes,
    addToCart: addDraftItem,
    updateQty,
    removeItem,
    clearCart,
    setCustomerId,
    setDiscount,
    setPaidAmount,
    setPaymentMethod,
    setNotes,
    updateUnitPrice,
    clearDraft,
    syncCartStock,
  } = useBillingDraft();

  const [tab, setTab] = useState<Tab>('new');
  const [search, setSearch] = useState('');
  const [receiptBill, setReceiptBill] = useState<Bill | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [history, setHistory] = useState<PriceHistoryRow[]>([]);

  useEffect(() => {
    syncCartStock(state.products);
  }, [state.products, syncCartStock]);

  useEffect(() => {
    if (selectedProductId && !cart.some((item) => item.productId === selectedProductId)) {
      setSelectedProductId(null);
    }
  }, [cart, selectedProductId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (tab !== 'new' || event.key.toLowerCase() !== 'h' || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      event.preventDefault();
      const productId = selectedProductId && cart.some((item) => item.productId === selectedProductId)
        ? selectedProductId
        : cart.length === 1
          ? cart[0].productId
          : null;
      if (!productId) {
        toast.error(t('priceHistoryHint'));
        return;
      }
      setSelectedProductId(productId);
      setHistoryOpen(true);
      setHistoryLoading(true);
      setHistory([]);
      void billsApi
        .priceHistory(productId, customerId || undefined)
        .then(setHistory)
        .catch(() => {
          setHistory([]);
          toast.error(t('noPriceHistory'));
        })
        .finally(() => setHistoryLoading(false));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, selectedProductId, cart, customerId, t, toast]);

  const searchResults = useMemo(() => {
    if (!search.trim()) return [];
    return state.products.filter((p) => p.quantity > 0 && productMatchesSearch(search, p));
  }, [search, state.products]);

  const subtotal = cart.reduce((s, i) => s + i.total, 0);
  const total = Math.max(0, subtotal - discount);

  const addToCart = (productId: string) => {
    const product = state.products.find((p) => p.id === productId);
    if (!product || product.quantity <= 0) return;
    addDraftItem({
      productId: product.id,
      productName: lang === 'ur' ? product.nameUrdu : product.name,
      partNumber: product.partNumber,
      brand: product.brand,
      quantity: 1,
      unitPrice: product.salePrice,
      total: product.salePrice,
      maxQty: product.quantity,
    });
    setSearch('');
  };

  const completeBill = async () => {
    if (isDemo || cart.length === 0 || saving) return;
    const customer = customerId
      ? state.customers.find((c) => c.id === customerId)
      : undefined;
    const paid = paymentMethod === 'credit' ? 0 : (paidAmount || total);
    const udhaar = Math.max(0, total - paid);
    if (customer?.creditLocked && Number(customer.balance) + udhaar > Number(customer.creditLimit) + 0.01) {
      toast.error(t('creditLockBlocked').replace('{limit}', formatPKR(customer.creditLimit)));
      return;
    }
    setSaving(true);
    try {
      const created = (await dispatch({
        type: 'ADD_BILL',
        payload: {
          customerId: customer?.id,
          customerName: customer?.name,
          items: cart.map(({ maxQty: _, ...item }) => item),
          subtotal,
          discount,
          total,
          paidAmount: paid,
          paymentMethod,
          notes,
        },
        idempotencyKey: newIdempotencyKey(),
      })) as Bill;
      setReceiptBill(created);
      setShowReceipt(true);
      clearDraft();
    } catch {
      /* toast handled in store */
    } finally {
      setSaving(false);
    }
  };

  const handleCustomerSelect = (value: string) => {
    if (value === ADD_NEW_CUSTOMER) {
      setAddCustomerOpen(true);
      return;
    }
    setCustomerId(value);
  };

  const handleCustomerCreated = (customer: Customer) => {
    if (customer?.id) setCustomerId(customer.id);
  };

  const handlePrint = () => printThermalReceipt();

  const handleWhatsApp = () => {
    if (!receiptBill) return;
    const phone = receiptBill.customerId
      ? state.customers.find((c) => c.id === receiptBill.customerId)?.phone ?? '03001234567'
      : '03001234567';
    const text = buildBillWhatsAppText(
      t('shopInfo'),
      receiptBill.billNumber,
      receiptBill.items.map((i) => ({ name: i.productName, qty: i.quantity, total: i.total })),
      receiptBill.total,
      receiptBill.paidAmount,
      receiptBill.total - receiptBill.paidAmount,
    );
    window.open(whatsappBillLink(phone, text), '_blank');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">{t('billing')}</h1>
        <div className="flex rounded-lg border border-[var(--color-border)] p-1 bg-[var(--color-surface)]">
          <button
            onClick={() => setTab('new')}
            className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
              tab === 'new'
                ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300 shadow-sm'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-elevated)]'
            }`}
          >
            {t('newBill')}
          </button>
          <button
            onClick={() => setTab('records')}
            className={`px-4 py-2 text-sm font-semibold rounded-md transition-colors ${
              tab === 'records'
                ? 'bg-brand-50 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300 shadow-sm'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-elevated)]'
            }`}
          >
            {t('billRecords')}
          </button>
        </div>
      </div>

      {tab === 'records' ? (
        <BillRecordsPanel />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
          <div className="xl:col-span-3 space-y-4">
            <SearchInput value={search} onChange={setSearch} placeholder={`${t('search')} — name, brand...`} />

            {searchResults.length > 0 && (
              <Card>
                <div className="space-y-2 -m-2">
                  {searchResults.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => addToCart(p.id)}
                      className="w-full flex items-center justify-between p-3 rounded-lg hover:bg-[var(--color-surface-elevated)] text-start transition-colors"
                    >
                      <div>
                        <p className="font-medium">{lang === 'ur' ? p.nameUrdu : p.name}</p>
                        {p.brand && (
                          <p className="text-xs text-[var(--color-text-muted)]">{p.brand}</p>
                        )}
                      </div>
                      <div className="text-end">
                        <p className="font-semibold">{formatPKR(p.salePrice)}</p>
                        {(p.retailPrice ?? 0) > 0 && (
                          <p className="text-xs text-[var(--color-text-muted)]">
                            {t('retailPrice')}: {formatPKR(p.retailPrice ?? 0)}
                          </p>
                        )}
                        <p className="text-xs text-[var(--color-text-muted)]">{t('stock')}: {p.quantity}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </Card>
            )}

            <Card title={`${t('items')} (${cart.length})`} action={
              cart.length > 0 && <Button variant="ghost" size="sm" onClick={clearCart}>{t('clearCart')}</Button>
            }>
              {cart.length === 0 ? (
                <div className="text-center py-12 text-[var(--color-text-muted)]">
                  <ShoppingCart size={40} className="mx-auto mb-3 opacity-40" />
                  <p>{t('search')} {t('addToBill').toLowerCase()}</p>
                </div>
              ) : (
                <div className="space-y-3 -m-2">
                  {cart.map((item, index) => {
                    const retail = state.products.find((p) => p.id === item.productId)?.retailPrice ?? 0;
                    return (
                    <div
                      key={item.productId}
                      onClick={() => setSelectedProductId(item.productId)}
                      className={`flex items-center gap-3 p-3 rounded-lg bg-[var(--color-surface-elevated)] cursor-pointer ${
                        selectedProductId === item.productId ? 'ring-2 ring-[var(--color-accent)]' : ''
                      }`}
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-brand-100 text-xs font-bold text-brand-800 dark:bg-brand-900/60 dark:text-brand-200">
                        {index + 1}
                      </span>
                      <div
                        className="flex-1 min-w-0 has-tip"
                        data-tip={item.brand ? `${item.productName} · ${item.brand}` : item.productName}
                      >
                        <p className="font-medium truncate">{item.productName}</p>
                        <p className="text-xs text-[var(--color-text-muted)]">
                          {item.brand ? `${item.brand} · ` : ''}{t('rate')}
                          {retail > 0 ? ` · ${t('retailPrice')} ${formatPKR(retail)}` : ''}
                        </p>
                      </div>
                      <input
                        type="number"
                        min={0}
                        value={item.unitPrice}
                        onChange={(e) => updateUnitPrice(item.productId, +e.target.value)}
                        className="w-24 px-2 py-1.5 text-sm text-end rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)]"
                        aria-label={t('rate')}
                      />
                      <QtyStepper
                        value={item.quantity}
                        max={item.maxQty}
                        onChange={(qty) => updateQty(item.productId, qty)}
                        onDecrementToZero={() => removeItem(item.productId)}
                      />
                      <p className="font-semibold w-24 text-end">{formatPKR(item.total)}</p>
                      <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => removeItem(item.productId)} />
                    </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          <div className="xl:col-span-2 space-y-4">
            <Card title={t('createBill')}>
              <div className="space-y-4">
                <Select
                  label={t('selectCustomer')}
                  value={customerId}
                  onChange={(e) => handleCustomerSelect(e.target.value)}
                  options={[
                    { value: '', label: t('walkIn') },
                    ...(isDemo ? [] : [{ value: ADD_NEW_CUSTOMER, label: t('addNew') }]),
                    ...state.customers.map((c) => ({ value: c.id, label: `${c.name} (${c.phone})` })),
                  ]}
                />
                {(() => {
                  const chosen = customerId ? state.customers.find((row) => row.id === customerId) : undefined;
                  if (!chosen?.creditLocked) return null;
                  return (
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                      {t('creditLocked')} · {formatPKR(chosen.creditLimit)}
                    </p>
                  );
                })()}
                <Input label={t('discount')} type="number" value={discount} onChange={(e) => setDiscount(+e.target.value)} />
                <Select
                  label={t('paymentMethod')}
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  options={[
                    { value: 'cash', label: t('cash') },
                    { value: 'bank', label: t('bank') },
                    { value: 'credit', label: t('creditSale') },
                    { value: 'mixed', label: t('mixed') },
                  ]}
                />
                {paymentMethod !== 'credit' && (
                  <Input label={t('paid')} type="number" value={paidAmount || total} onChange={(e) => setPaidAmount(+e.target.value)} />
                )}
                <Input label={t('notes')} value={notes} onChange={(e) => setNotes(e.target.value)} />

                <div className="pt-4 border-t border-[var(--color-border)] space-y-2">
                  <div className="flex justify-between text-sm"><span>{t('subtotal')}</span><span>{formatPKR(subtotal)}</span></div>
                  {discount > 0 && <div className="flex justify-between text-sm text-red-500"><span>{t('discount')}</span><span>-{formatPKR(discount)}</span></div>}
                  <div className="flex justify-between text-lg font-bold"><span>{t('total')}</span><span>{formatPKR(total)}</span></div>
                  {paymentMethod !== 'credit' && total - (paidAmount || total) > 0 && (
                    <div className="flex justify-between text-sm text-amber-600"><span>{t('due')}</span><span>{formatPKR(total - (paidAmount || total))}</span></div>
                  )}
                </div>

                <Button className="w-full" size="lg" onClick={() => void completeBill()} disabled={isDemo || cart.length === 0 || saving} title={isDemo ? t('demoCannotComplete') : undefined}>
                  {saving ? '…' : t('completeBill')}
                </Button>
                {isDemo && (
                  <p className="text-xs text-center text-amber-600 dark:text-amber-400">{t('demoCannotComplete')}</p>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      <CustomerFormModal
        open={addCustomerOpen}
        onClose={() => setAddCustomerOpen(false)}
        onSaved={handleCustomerCreated}
      />

      <Modal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={t('priceHistory')}
      >
        {(() => {
          const item = cart.find((row) => row.productId === selectedProductId);
          const customer = customerId ? state.customers.find((row) => row.id === customerId) : undefined;
          return (
            <div className="space-y-3">
              <p className="text-sm">
                <span className="font-semibold">{item?.productName}</span>
                {' · '}
                {customer ? customer.name : t('walkIn')}
              </p>
              {historyLoading ? (
                <p className="text-sm text-[var(--color-text-muted)]">…</p>
              ) : history.length === 0 ? (
                <p className="text-sm text-[var(--color-text-muted)]">{t('noPriceHistory')}</p>
              ) : (
                <ul className="max-h-80 space-y-2 overflow-y-auto">
                  {history.map((row) => (
                    <li key={`${row.billNumber}-${row.soldOn}-${row.unitPrice}`} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] px-3 py-2.5">
                      <div>
                        <p className="font-semibold">{formatPKR(row.unitPrice)}</p>
                        <p className="text-xs text-[var(--color-text-muted)]">
                          {formatDateShort(row.soldOn)} · {row.billNumber} · {t('quantity')} {row.quantity}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })()}
      </Modal>

      <Modal open={showReceipt} onClose={() => setShowReceipt(false)} title={t('thermalReceipt')} size="sm">
        {receiptBill && (
          <>
            <ThermalReceipt bill={receiptBill} />
            <div className="flex gap-2 mt-4 justify-center no-print">
              <Button variant="secondary" icon={<Printer size={16} />} onClick={handlePrint}>{t('printBill')}</Button>
              <Button variant="success" icon={<MessageCircle size={16} />} onClick={handleWhatsApp}>{t('shareWhatsApp')}</Button>
              <Button variant="secondary" onClick={() => { setShowReceipt(false); setTab('records'); }}>{t('billRecords')}</Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
