import { ArrowRight, ListOrdered, MonitorSmartphone, Radio, ScrollText, Timer } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APP_LOGIN_URL } from '@/components/PublicLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const PILLARS = [
  {
    icon: ListOrdered,
    title: 'Rundown Editor',
    text: 'Susun segmen lengkap dengan durasi, cue MC, PIC, dan catatan produksi. Urutan dapat digeser kapan saja, termasuk impor dari CSV.',
  },
  {
    icon: Timer,
    title: 'Showtime Live',
    text: 'Timer per segmen dengan tombol HOLD, NEXT, dan BACK. Status telat atau cepat selalu terlihat oleh seluruh kru secara real-time.',
  },
  {
    icon: ScrollText,
    title: 'Prompter Mode',
    text: 'Teks cue MC tampil besar dan bergeser sinkron mengikuti segmen aktif — di ponsel maupun laptop, tanpa langkah tambahan.',
  },
  {
    icon: MonitorSmartphone,
    title: 'Stage Monitor',
    text: 'Satu tautan publik untuk layar panggung. Kontennya fleksibel per layar: prompter saja, catatan produksi, catatan teknis LED/kru live, atau rundown lengkap.',
  },
];

export function AboutPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-muted-foreground">
        <Radio className="h-3.5 w-3.5 text-primary" /> Tentang JSHOWMANAGEMENT
      </p>
      <h1 className="mt-5 max-w-3xl font-display text-4xl font-bold leading-[1.12] tracking-tight sm:text-5xl">
        Mengelola show secara profesional, <span className="text-brand-gradient">dari satu layar.</span>
      </h1>
      <div className="mt-6 max-w-3xl space-y-4 text-base leading-relaxed text-muted-foreground">
        <p>
          JSHOWMANAGEMENT adalah platform manajemen pertunjukan yang dibangun untuk show manager, stage manager, MC,
          operator LED, dan kru produksi. Platform ini menyatukan penyusunan rundown, pengendalian siaran langsung,
          prompter, dan layar panggung dalam satu tempat — sehingga setiap perubahan yang dilakukan di ruang kontrol
          langsung tercermin di seluruh perangkat kru, tanpa perlu penyegaran halaman.
        </p>
        <p>
          Kami percaya profesionalisme sebuah acara ditentukan oleh ketepatan alur dan kejelasan informasi di setiap
          detiknya. Karena itu setiap fitur dirancang prescis: timer yang tidak meleset, urutan segmen yang terkunci
          terhadap klik ganda, catatan produksi dan teknis yang tampil hanya pada layar yang membutuhkan, serta
          sinkronisasi real-time antara aplikasi web dan desktop (termasuk pemicu Resolume OSC dan pemutaran
          presentasi PPT/PDF langsung dari laptop operator).
        </p>
        <p>
          Baik untuk acara rutin berskala kecil maupun festival berskala besar, JSHOWMANAGEMENT tumbuh mengikuti
          kebutuhan tim produksi Indonesia — dengan antarmuka berbahasa Indonesia, zona waktu Asia/Jakarta, dan
          dukungan pembayaran lokal melalui virtual account bank serta QRIS GoPay.
        </p>
      </div>

      <div className="mt-12 grid gap-4 sm:grid-cols-2">
        {PILLARS.map((p) => (
          <Card key={p.title} className="transition-colors hover:border-primary/50">
            <CardHeader>
              <span className="mb-2 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <p.icon className="h-5 w-5" />
              </span>
              <CardTitle className="text-base">{p.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm leading-relaxed text-muted-foreground">{p.text}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-12 rounded-3xl border border-primary/40 bg-primary/10 px-6 py-8 text-center sm:px-10">
        <h2 className="font-display text-2xl font-bold tracking-tight">Siap menjalankan show berikutnya?</h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
          Buat rundown pertama Anda dalam hitungan menit — gratis untuk memulai, tanpa kartu kredit.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button asChild size="lg">
            <a href={APP_LOGIN_URL}>
              Buka Aplikasi <ArrowRight />
            </a>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/kontak">Hubungi kami</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
