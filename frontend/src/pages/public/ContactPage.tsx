import { CheckCircle2, Clock, Mail, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { api, apiErrorMessage } from '@/lib/api';

function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
      {children}
    </label>
  );
}

export function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      await api.post('/contact', {
        name: name.trim(),
        email: email.trim(),
        subject: subject.trim() || undefined,
        message: message.trim(),
      });
      setSent(true);
      toast.success('Pesan terkirim. Terima kasih telah menghubungi kami.');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengirim pesan. Coba lagi sebentar lagi.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-muted-foreground">
        <Mail className="h-3.5 w-3.5 text-primary" /> Hubungi Kami
      </p>
      <h1 className="mt-5 font-display text-4xl font-bold leading-[1.12] tracking-tight sm:text-5xl">
        Kami siap membantu <span className="text-brand-gradient">tim Anda.</span>
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
        Pertanyaan tentang langganan, fitur, atau kebutuhan produksi khusus? Kirim pesan melalui formulir berikut — tim
        kami akan membalas maksimal satu hari kerja.
      </p>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader>
            <CardTitle>Kirim pesan</CardTitle>
          </CardHeader>
          <CardContent>
            {sent ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
                <CheckCircle2 className="h-12 w-12 text-success" />
                <p className="font-display text-lg font-bold">Pesan Anda telah terkirim</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Terima kasih telah menghubungi JSHOWMANAGEMENT. Kami akan membalas ke alamat email yang Anda cantumkan.
                </p>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSent(false);
                    setSubject('');
                    setMessage('');
                  }}
                >
                  Kirim pesan lain
                </Button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-4" noValidate>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="contact-name">Nama lengkap</Label>
                    <Input id="contact-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Nama Anda" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="contact-email">Email</Label>
                    <Input id="contact-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="nama@email.com" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contact-subject">Subjek (opsional)</Label>
                  <Input id="contact-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Mis. Pertanyaan langganan Team" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="contact-message">Pesan</Label>
                  <textarea
                    id="contact-message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    required
                    rows={6}
                    className="w-full rounded-xl border border-input bg-background/60 px-3.5 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    placeholder="Tuliskan kebutuhan atau pertanyaan Anda secara ringkas…"
                  />
                  <p className="text-xs text-muted-foreground">Minimal 10 karakter. Data formulir ini hanya digunakan untuk membalas pertanyaan Anda.</p>
                </div>
                <Button type="submit" size="lg" disabled={sending}>
                  {sending ? <Spinner /> : <Send />} Kirim pesan
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <aside className="space-y-4">
          <Card>
            <CardContent className="space-y-3 pt-5">
              <p className="flex items-center gap-2 font-semibold">
                <Mail className="h-4 w-4 text-primary" /> Email dukungan
              </p>
              <a href="mailto:halo@jshow.my.id" className="text-sm text-primary underline-offset-2 hover:underline">
                halo@jshow.my.id
              </a>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Untuk kendala akun, pembayaran, dan kerja sama — cantumkan alamat email akun Anda agar kami dapat memverifikasi lebih cepat.
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-3 pt-5">
              <p className="flex items-center gap-2 font-semibold">
                <Clock className="h-4 w-4 text-primary" /> Jam layanan
              </p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Senin–Sabtu, pukul 09.00–18.00 WIB. Di luar jam tersebut pesan tetap kami terima dan dibalas pada hari kerja berikutnya.
              </p>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
