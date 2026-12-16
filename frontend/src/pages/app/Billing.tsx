import {
  BadgeCheck,
  Ban,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Landmark,
  Percent,
  QrCode,
  X,
  XCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton, Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, apiErrorMessage } from '@/lib/api';
import type { DiscountQuote, PaymentTransaction, Plan, SubscriptionMe } from '@/lib/types';
import { cn, formatDateTime, formatIDR } from '@/lib/utils';

type PayMethod = 'bank_transfer' | 'qris';

const BANKS = [
  { value: 'bri', label: 'BRI' },
  { value: 'bni', label: 'BNI' },
  { value: 'mandiri', label: 'Mandiri' },
  { value: 'bsi', label: 'BSI' },
];

export function BillingPage() {
  const outlet = useOutletContext<{ refreshSubscription?: () => Promise<SubscriptionMe | null> }>();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [me, setMe] = useState<SubscriptionMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedCode, setSelectedCode] = useState('pro');
  const [method, setMethod] = useState<PayMethod>('bank_transfer');
  const [bank, setBank] = useState('bri');
  const [discountInput, setDiscountInput] = useState('');
  const [discountQuote, setDiscountQuote] = useState<DiscountQuote | null>(null);
  const [applyingDiscount, setApplyingDiscount] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [subStopOpen, setSubStopOpen] = useState(false);
  const [subStopNowOpen, setSubStopNowOpen] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  const [transaction, setTransaction] = useState<PaymentTransaction | null>(null);
  const [history, setHistory] = useState<PaymentTransaction[]>([]);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [plansRes, meRes, historyRes] = await Promise.all([
        api.get<Plan[]>('/billing/plans'),
        api.get<SubscriptionMe>('/billing/subscription/me'),
        api.get<PaymentTransaction[]>('/billing/transactions'),
      ]);
      setPlans(plansRes.data);
      setMe(meRes.data);
      setHistory(historyRes.data);
      setLoadError(null);
    } catch (err) {
      setLoadError(apiErrorMessage(err, 'Gagal memuat data langganan.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadAll]);

  const stopSubscription = async (immediate: boolean) => {
    setSubBusy(true);
    try {
      const res = await api.post<SubscriptionMe>('/billing/subscription/cancel', { immediate });
      setMe(res.data);
      await outlet.refreshSubscription?.().catch(() => null);
      toast.success(
        immediate
          ? 'Langganan dihentikan sekarang — kamu kembali ke plan Free.'
          : 'Langganan akan berhenti otomatis di akhir masa aktif.',
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghentikan langganan.'));
    } finally {
      setSubBusy(false);
      setSubStopOpen(false);
      setSubStopNowOpen(false);
    }
  };

  const undoStopSubscription = async () => {
    setSubBusy(true);
    try {
      const res = await api.post<SubscriptionMe>('/billing/subscription/uncancel');
      setMe(res.data);
      await outlet.refreshSubscription?.().catch(() => null);
      toast.success('Berhenti langganan dibatalkan — langganan tetap aktif.');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal membatalkan berhenti langganan.'));
    } finally {
      setSubBusy(false);
    }
  };

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const pollTransaction = useCallback(
    (transactionId: number) => {
      stopPolling();
      pollRef.current = setInterval(async () => {
        try {
          const res = await api.get<PaymentTransaction>(`/billing/transactions/${transactionId}`);
          setTransaction(res.data);
          if (res.data.status === 'paid') {
            stopPolling();
            toast.success('Pembayaran diterima — langganan aktif');
            void loadAll();
            void outlet.refreshSubscription?.();
          } else if (res.data.status === 'failed' || res.data.status === 'refunded') {
            stopPolling();
            toast.error('Pembayaran gagal atau kedaluwarsa. Buat transaksi baru.');
            void loadAll();
          } else if (res.data.status === 'cancelled') {
            stopPolling();
            toast.info('Transaksi dibatalkan');
            void loadAll();
          }
        } catch {
          // Keep polling; transient network errors are expected on flaky links.
        }
      }, 5_000);
    },
    [loadAll, outlet],
  );

  const applyDiscount = async () => {
    const code = discountInput.trim();
    if (!code) {
      toast.error('Masukkan kode diskon terlebih dahulu.');
      return;
    }
    if (!selectedCode) return;
    setApplyingDiscount(true);
    try {
      const res = await api.post<DiscountQuote>('/billing/discounts/validate', { code, planCode: selectedCode });
      setDiscountQuote(res.data);
      toast.success(`Kode ${res.data.code} terpasang — hemat ${formatIDR(res.data.discountAmountIdr)}`);
    } catch (err) {
      setDiscountQuote(null);
      toast.error(apiErrorMessage(err, 'Kode diskon tidak valid.'));
    } finally {
      setApplyingDiscount(false);
    }
  };

  const cancelTransaction = async () => {
    if (!transaction) return;
    setCancelling(true);
    try {
      const res = await api.post<PaymentTransaction>(`/billing/transactions/${transaction.transactionId}/cancel`);
      stopPolling();
      setTransaction(res.data);
      setCancelConfirmOpen(false);
      toast.info('Transaksi dibatalkan');
      void loadAll();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal membatalkan transaksi.'));
    } finally {
      setCancelling(false);
    }
  };

  const submitCheckout = async () => {
    const plan = plans.find((p) => p.code === selectedCode);
    if (!plan || plan.priceIdr === 0) {
      toast.error('Pilih plan berbayar terlebih dahulu.');
      return;
    }
    setCheckingOut(true);
    try {
      const body: Record<string, string> = { planCode: plan.code, paymentType: method };
      if (method === 'bank_transfer') body.bank = bank;
      if (discountQuote) body.discountCode = discountQuote.code;
      const res = await api.post<PaymentTransaction>('/billing/checkout', body);
      setTransaction(res.data);
      toast.success('Transaksi dibuat — selesaikan pembayaran');
      pollTransaction(res.data.transactionId);
      void loadAll();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal membuat transaksi.'));
    } finally {
      setCheckingOut(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} disalin`);
    } catch {
      toast.error('Tidak bisa menyalin otomatis — salin manual ya.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-56" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      </div>
    );
  }

  const paidPlans = plans.filter((p) => p.priceIdr > 0);
  const selected = plans.find((p) => p.code === selectedCode) ?? paidPlans[0];
  const isPaidNow = transaction?.status === 'paid';
  const isLocalInstance = me?.plan.code === 'local';

  if (isLocalInstance && me) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Langganan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Instance ini adalah SERVER JSHOWMANAGEMENT LOKAL — tidak ada langganan atau pembayaran di sini.
          </p>
        </div>
        <Card>
          <CardContent className="space-y-4 pt-6">
            <p className="flex flex-wrap items-center gap-2 font-display text-lg font-bold">
              {me.plan.name} <Badge variant="success">Tanpa batas</Badge>
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Setiap akun di server lokal ini langsung mendapat semua batas terbuka penuh: rundown, kru per
              rundown, layar monitor, dan waktu HOLD tanpa batas. Akun dibuat oleh pemegang aplikasi server lokal —
              tidak ada yang perlu dibeli atau diperpanjang per akun.
            </p>
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-xl border border-border px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Pemakaian rundown</p>
                <p className="mt-1 font-medium">{me.usage.rundowns} / ∞</p>
              </div>
              <div className="rounded-xl border border-border px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Kru per rundown</p>
                <p className="mt-1 font-medium">∞</p>
              </div>
              <div className="rounded-xl border border-border px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Monitor &amp; HOLD</p>
                <p className="mt-1 font-medium">∞ · ∞</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">Langganan</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {me?.isPaidActive
            ? `Plan ${me.plan.name} aktif sampai ${formatDateTime(me.subscription?.currentPeriodEnd)}${me.subscription?.cancelAtPeriodEnd ? ' — lalu berhenti otomatis (langganan sudah dijadwalkan berhenti)' : ''}`
            : `Plan saat ini: ${me?.plan.name ?? 'Free'} — upgrade untuk batas yang lebih besar.`}
        </p>
      </div>

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm" role="alert">
          <span>{loadError}</span>
          <Button variant="outline" size="sm" onClick={() => void loadAll()}>Coba lagi</Button>
        </div>
      )}

      {me && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-3 pt-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Plan efektif</p>
              <p className="mt-1 flex items-center gap-2 font-display text-lg font-bold">
                {me.plan.name}
                {me.isPaidActive ? <Badge variant="success">Aktif</Badge> : <Badge variant="secondary">Free tier</Badge>}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Pemakaian rundown</p>
              <p className="mt-1 font-medium">
                {me.usage.rundowns} / {me.limits.maxRundowns ?? '∞'}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Batas per rundown</p>
              <p className="mt-1 font-medium">
                {me.limits.maxCrewPerRundown ?? '∞'} kru · {me.limits.maxOutputsPerRundown ?? '∞'} monitor
              </p>
            </div>
            {me.isPaidActive && (
              <div className="ml-auto">
                {me.subscription?.cancelAtPeriodEnd ? (
                  <div className="text-right">
                    <Badge variant="warning">Berhenti {formatDateTime(me.subscription.currentPeriodEnd)}</Badge>
                    <div className="mt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={subBusy}
                        onClick={() => void undoStopSubscription()}
                      >
                        Batalkan berhenti langganan
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={subBusy} onClick={() => setSubStopNowOpen(true)}>
                      <Ban /> Berhenti sekarang
                    </Button>
                    <Button variant="destructive" size="sm" disabled={subBusy} onClick={() => setSubStopOpen(true)}>
                      <Ban /> Stop langganan
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <section aria-label="Pilih plan">
        <h2 className="font-display text-lg font-semibold">Plan bulanan</h2>
        <div className="mt-3 grid gap-4 md:grid-cols-3">
          {paidPlans.map((plan) => {
            const active = selected?.code === plan.code;
            return (
              <button
                key={plan.code}
                type="button"
                onClick={() => {
                  setSelectedCode(plan.code);
                  setDiscountQuote(null);
                }}
                aria-pressed={active}
                className={cn(
                  'rounded-2xl border p-5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active ? 'border-primary/70 bg-primary/10 shadow-[0_0_0_1px] shadow-primary/40' : 'border-border bg-card hover:border-primary/40',
                )}
              >
                <span className="flex items-center justify-between">
                  <span className="font-display font-bold">{plan.name}</span>
                  {me?.plan.code === plan.code && me.isPaidActive && <Badge variant="success">Aktif</Badge>}
                </span>
                <span className="mt-1 block text-sm text-muted-foreground">{plan.description}</span>
                <span className="mt-4 block">
                  <span className="font-display text-3xl font-bold">{formatIDR(plan.priceIdr)}</span>
                  <span className="text-sm text-muted-foreground"> /bulan</span>
                </span>
                <span className="mt-4 block space-y-1.5 text-sm text-muted-foreground">
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-success" /> {plan.maxRundowns === null ? 'Rundown tanpa batas' : `Maks ${plan.maxRundowns} rundown`}</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-success" /> {plan.maxCrewPerRundown === null ? 'Kru tanpa batas' : `Maks ${plan.maxCrewPerRundown} kru/rundown`}</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-success" /> {plan.maxOutputsPerRundown === null ? 'Monitor tanpa batas' : `Maks ${plan.maxOutputsPerRundown} layar monitor`}</span>
                  <span className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-success" /> {plan.maxHoldMinutes === null ? 'HOLD tanpa batas waktu' : plan.maxHoldMinutes === 0 ? 'HOLD tidak tersedia' : `HOLD maks ${plan.maxHoldMinutes} menit`}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="h-4 w-4 text-primary" /> Pembayaran — {selected?.name ?? 'Pilih plan'} ({selected ? formatIDR(selected.priceIdr) : '—'})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Metode pembayaran">
            {[
              { value: 'bank_transfer' as PayMethod, label: 'Virtual Account', desc: 'BRI, BNI, Mandiri, BSI', icon: Landmark },
              { value: 'qris' as PayMethod, label: 'QRIS GoPay', desc: 'Sumber dana GoPay', icon: QrCode },
            ].map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={method === m.value}
                onClick={() => setMethod(m.value)}
                className={cn(
                  'rounded-2xl border p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  method === m.value ? 'border-primary/70 bg-primary/10' : 'border-border bg-background/40 hover:border-primary/40',
                )}
              >
                <m.icon className="h-5 w-5 text-primary" />
                <span className="mt-2 block font-semibold">{m.label}</span>
                <span className="block text-xs text-muted-foreground">{m.desc}</span>
              </button>
            ))}
          </div>

          {method === 'bank_transfer' && (
            <div className="max-w-xs space-y-1.5">
              <label className="text-sm font-medium" htmlFor="bank-select">Bank</label>
              <Select value={bank} onValueChange={setBank}>
                <SelectTrigger id="bank-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {BANKS.map((b) => (
                    <SelectItem key={b.value} value={b.value}>{b.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="max-w-md space-y-1.5">
            <label className="text-sm font-medium" htmlFor="discount-code">Kode diskon</label>
            {discountQuote ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-success/40 bg-success/10 px-3.5 py-2.5">
                <span className="flex items-center gap-2 text-sm font-medium text-success">
                  <Percent className="h-4 w-4" />
                  {discountQuote.code} — potongan {formatIDR(discountQuote.discountAmountIdr)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Hapus kode diskon"
                  onClick={() => {
                    setDiscountQuote(null);
                    setDiscountInput('');
                  }}
                >
                  <X />
                </Button>
              </div>
            ) : (
              <div className="flex gap-2">
                <Input
                  id="discount-code"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.target.value)}
                  placeholder="Mis. HEMAT20"
                  className="uppercase"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void applyDiscount();
                    }
                  }}
                />
                <Button variant="secondary" disabled={applyingDiscount || !discountInput.trim()} onClick={() => void applyDiscount()}>
                  {applyingDiscount && <Spinner />}
                  Terapkan
                </Button>
              </div>
            )}
          </div>

          <Button size="lg" className="w-full sm:w-auto" disabled={checkingOut || !selected} onClick={() => void submitCheckout()}>
            {checkingOut && <Spinner />}
            Bayar {discountQuote ? formatIDR(discountQuote.finalAmountIdr) : selected ? formatIDR(selected.priceIdr) : ''} via {method === 'bank_transfer' ? `Virtual Account ${bank.toUpperCase()}` : 'QRIS GoPay'}
          </Button>
          {discountQuote && selected && (
            <p className="-mt-2 text-xs text-muted-foreground">
              Harga awal <span className="line-through">{formatIDR(discountQuote.originalAmountIdr)}</span> · diskon {discountQuote.code} −{formatIDR(discountQuote.discountAmountIdr)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Transaksi diproses Midtrans. Masa aktif bertambah {selected?.periodDays ?? 30} hari dari masa aktif berjalan (atau dari sekarang bila sudah habis).
          </p>

          {transaction && (
            <div
              className={cn(
                'rounded-2xl border p-5',
                isPaidNow ? 'border-success/40 bg-success/10' : transaction.status === 'failed' ? 'border-destructive/40 bg-destructive/10' : 'border-primary/40 bg-primary/5',
              )}
              role="status"
            >
              <div className="flex flex-wrap items-center gap-2">
                {isPaidNow ? <BadgeCheck className="h-5 w-5 text-success" /> : transaction.status === 'failed' ? <XCircle className="h-5 w-5 text-destructive" /> : <CreditCard className="h-5 w-5 text-primary animate-pulse" />}
                <h3 className="font-display font-bold">
                  {isPaidNow ? 'Pembayaran diterima — langganan aktif' : transaction.status === 'failed' ? 'Pembayaran gagal / kedaluwarsa' : transaction.status === 'cancelled' ? 'Transaksi dibatalkan' : transaction.status === 'refunded' ? 'Pembayaran direfund' : 'Selesaikan pembayaran'}
                </h3>
                <Badge variant={isPaidNow ? 'success' : transaction.status === 'failed' ? 'destructive' : 'secondary'}>{transaction.status}</Badge>
              </div>
              <p className="mt-1 font-mono text-xs text-muted-foreground">{transaction.orderId}</p>
              {transaction.discountAmountIdr > 0 && (
                <p className="mt-1 text-xs text-success">
                  Diskon {transaction.discountCode} −{formatIDR(transaction.discountAmountIdr)} · dibayar {formatIDR(transaction.amountIdr)}
                </p>
              )}

              {transaction.vaNumber && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <code className="rounded-lg bg-black/40 px-3 py-2 font-mono text-lg font-bold tabular-nums tracking-wider">{transaction.vaNumber}</code>
                  <Button variant="outline" size="sm" onClick={() => void copyText(transaction.vaNumber!, 'Nomor VA')}>
                    <Copy /> Salin VA
                  </Button>
                  <span className="text-xs text-muted-foreground">Virtual account {transaction.vaBank?.toUpperCase() ?? ''} · kedaluwarsa {formatDateTime(transaction.expiresAt)}</span>
                </div>
              )}
              {transaction.billKey && (
                <div className="mt-4 space-y-2 rounded-2xl border border-border bg-background/40 p-4">
                  <p className="font-display text-sm font-bold">Mandiri Bill Payment</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">Kode Biller</span>
                    <code className="rounded-lg bg-black/40 px-3 py-1.5 font-mono text-base font-bold tabular-nums tracking-wider">{transaction.billerCode ?? '70012'}</code>
                    <Button variant="outline" size="sm" onClick={() => void copyText(transaction.billerCode ?? '70012', 'Kode biller')}>
                      <Copy /> Salin
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">Bill Key</span>
                    <code className="rounded-lg bg-black/40 px-3 py-1.5 font-mono text-base font-bold tabular-nums tracking-wider">{transaction.billKey}</code>
                    <Button variant="outline" size="sm" onClick={() => void copyText(transaction.billKey!, 'Bill key')}>
                      <Copy /> Salin
                    </Button>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Bayar via Mandiri ATM / m-banking (Livin&apos;): pilih menu Bayar → Lainnya → Mandiri Bill Payment, masukkan kode biller lalu bill key di atas. Kedaluwarsa {formatDateTime(transaction.expiresAt)}.
                  </p>
                </div>
              )}
              {transaction.qrString && (
                <div className="mt-4 rounded-2xl border border-border bg-background/40 p-4">
                  <div className="mx-auto w-full max-w-[280px] rounded-xl bg-white p-3">
                    <QRCodeSVG
                      value={transaction.qrString}
                      className="aspect-square h-auto w-full"
                      fgColor="#000000"
                      bgColor="#FFFFFF"
                      level="M"
                    />
                  </div>
                  <p className="mt-2.5 text-center text-xs text-muted-foreground">
                    Pindai dengan GoPay atau aplikasi m-banking/e-wallet berlogo QRIS · kedaluwarsa {formatDateTime(transaction.expiresAt)}
                  </p>
                </div>
              )}
              {transaction.deeplink && (
                <Button asChild className="mt-4" variant="secondary">
                  <a href={transaction.deeplink} target="_blank" rel="noreferrer">
                    Buka aplikasi GoPay <ExternalLink />
                  </a>
                </Button>
              )}
              {!isPaidNow && transaction.status === 'pending' && (
                <>
                  <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner className="text-primary" /> Menunggu pembayaran… halaman ini memeriksa status tiap 5 detik.
                  </p>
                  <div className="mt-4">
                    <Button variant="outline" size="sm" disabled={cancelling} onClick={() => setCancelConfirmOpen(true)}>
                      Batalkan transaksi
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

      <ConfirmDialog
        open={subStopOpen}
        onOpenChange={(o) => !o && setSubStopOpen(false)}
        title="Stop langganan?"
        description={`Plan berbayar tetap aktif sampai ${formatDateTime(me?.subscription?.currentPeriodEnd)} — kamu tidak kehilangan sisa masa yang sudah dibayar. Setelah tanggal itu akun kembali ke plan Free dan batasnya menyesuaikan. Kamu bisa membatalkan penjadwalan ini kapan saja sebelum masa aktif habis.`}
        confirmLabel="Stop di akhir masa aktif"
        destructive
        loading={subBusy}
        onConfirm={() => void stopSubscription(false)}
      />

      <ConfirmDialog
        open={subStopNowOpen}
        onOpenChange={(o) => !o && setSubStopNowOpen(false)}
        title="Berhenti langganan sekarang?"
        description="Akses plan berbayar langsung berhenti sekarang juga dan akun kembali ke plan Free. Sisa masa aktif yang sudah dibayar tidak dikembalikan — untuk mengaktifkan lagi kamu perlu membeli plan."
        confirmLabel="Berhenti sekarang"
        destructive
        loading={subBusy}
        onConfirm={() => void stopSubscription(true)}
      />

      <ConfirmDialog
        open={cancelConfirmOpen}
        onOpenChange={(o) => !o && setCancelConfirmOpen(false)}
        title="Batalkan transaksi ini?"
        description="Transaksi pending ini akan dibatalkan dan nomor VA/QRIS tidak dapat dipakai lagi. Langganan tidak berubah."
        confirmLabel="Ya, batalkan"
        destructive
        onConfirm={() => void cancelTransaction()}
      />
        </CardContent>
      </Card>

      {history.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Riwayat transaksi</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="py-2 pr-3 font-semibold">Order</th>
                    <th className="py-2 pr-3 font-semibold">Plan</th>
                    <th className="py-2 pr-3 font-semibold">Nominal</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 font-semibold">Tanggal</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((t) => (
                    <tr key={t.transactionId} className="border-b border-border/60 last:border-0">
                      <td className="py-2.5 pr-3 font-mono text-xs">{t.orderId}</td>
                      <td className="py-2.5 pr-3 capitalize">{t.planCode}</td>
                      <td className="py-2.5 pr-3 font-mono tabular-nums">{formatIDR(t.amountIdr)}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={t.status === 'paid' ? 'success' : t.status === 'failed' ? 'destructive' : t.status === 'refunded' ? 'warning' : 'secondary'}>
                          {t.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-xs text-muted-foreground">{formatDateTime(t.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
