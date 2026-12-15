const UPDATED = '15 Desember 2026';

function LegalShell({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
}) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="font-display text-4xl font-bold leading-[1.12] tracking-tight">{title}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Terakhir diperbarui: {UPDATED}</p>
      <p className="mt-5 text-base leading-relaxed text-muted-foreground">{intro}</p>
      <div className="mt-10 space-y-8">
        {sections.map((s, i) => (
          <section key={s.heading}>
            <h2 className="font-display text-xl font-bold">
              {i + 1}. {s.heading}
            </h2>
            {s.paragraphs.map((p, j) => (
              <p key={j} className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
                {p}
              </p>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

export function PrivacyPolicyPage() {
  return (
    <LegalShell
      title="Kebijakan Privasi"
      intro="JSHOWMANAGEMENT menghormati privasi Anda. Kebijakan ini menjelaskan data apa yang kami kumpulkan, bagaimana kami menggunakannya, dan pilihan yang tersedia bagi Anda. Dengan menggunakan layanan ini, Anda menyetujui praktik sebagaimana diuraikan di bawah."
      sections={[
        {
          heading: 'Data yang kami kumpulkan',
          paragraphs: [
            'Data akun: nama, alamat email, dan nama pengguna yang Anda berikan saat mendaftar, baik melalui email/kata sandi maupun masuk dengan Google. Kata sandi disimpan dalam bentuk hash yang tidak dapat dibalik (bcrypt) dan tidak pernah kami simpan dalam bentuk teks biasa.',
            'Data konten: rundown, segmen, teks prompter, catatan produksi dan teknis, serta data operasional lain yang Anda buat di dalam platform. Data ini adalah milik Anda dan hanya digunakan untuk menjalankan layanan.',
            'Data transaksi: riwayat langganan dan status pembayaran. Pembayaran diproses oleh Midtrans; kami tidak menerima, meneruskan, atau menyimpan nomor kartu pembayaran Anda.',
            'Data teknis: log permintaan dan penggunaan layanan dalam jumlah terbatas (misalnya alamat IP pada log keamanan) untuk menjaga stabilitas, mencegah penyalahgunaan, dan mendiagnosis kesalahan.',
          ],
        },
        {
          heading: 'Cara kami menggunakan data',
          paragraphs: [
            'Kami menggunakan data Anda untuk menyediakan dan mengoperasikan layanan: autentikasi, penyimpanan rundown, sinkronisasi real-time antarperangkat, pemrosesan langganan, serta dukungan pelanggan atas permintaan Anda.',
            'Kami tidak menjual data pribadi Anda kepada pihak ketiga. Kami tidak menggunakan data konten Anda untuk iklan.',
          ],
        },
        {
          heading: 'Penyedia layanan pihak ketiga',
          paragraphs: [
            'Google (masuk dengan Google / OAuth), Midtrans (pemrosesan pembayaran virtual account dan QRIS), serta penyedia infrastruktur jaringan (Cloudflare) memproses data sebatas yang diperlukan untuk fungsi masing-masing, tunduk pada kebijakan privasi mereka.',
          ],
        },
        {
          heading: 'Cookie dan penyimpanan lokal',
          paragraphs: [
            'Kami menggunakan cookie refresh sesi yang bersifat HttpOnly (tidak dapat dibaca skrip halaman) untuk menjaga sesi masuk Anda secara aman, serta penyimpanan lokal peramban untuk mengingat tampilan, banner yang telah ditutup, dan preferensi antarmuka. Aplikasi desktop menyimpan sesi login dalam file terenkripsi sistem operasi pada perangkat Anda.',
          ],
        },
        {
          heading: 'Keamanan data',
          paragraphs: [
            'Akses data dilindungi melalui enkripsi saat transit (HTTPS), hash kata sandi, token sesi yang berputar dan dapat dicabut, serta pembatasan hak akses internal. Meskipun demikian, tidak ada sistem yang sepenuhnya bebas risiko; kami menganjurkan kata sandi yang kuat dan unik untuk akun Anda.',
          ],
        },
        {
          heading: 'Retensi dan penghapusan',
          paragraphs: [
            'Data akun dan konten dipertahankan selama akun Anda aktif. Catatan transaksi dipertahankan sesuai kewajiban pembukuan yang berlaku. Anda dapat meminta penghapusan akun beserta data pribadi terkait melalui halaman Kontak; penghapusan dapat bersifat permanen dan tidak dapat dibatalkan.',
          ],
        },
        {
          heading: 'Hak Anda',
          paragraphs: [
            'Anda berhak meminta akses, perbaikan, atau penghapusan data pribadi Anda, serta menarik persetujuan untuk komunikasi pemasaran kapan saja. Permintaan ditujukan melalui halaman Kontak dan akan kami proses dalam waktu yang wajar sesuai ketentuan yang berlaku di Indonesia.',
          ],
        },
        {
          heading: 'Perubahan kebijakan',
          paragraphs: [
            'Kami dapat memperbarui kebijakan ini dari waktu ke waktu. Perubahan material akan diumumkan melalui halaman ini dengan tanggal pembaruan terbaru. Penggunaan layanan yang berkelanjutan setelah perubahan berlaku berarti Anda menerima kebijakan yang diperbarui.',
          ],
        },
      ]}
    />
  );
}

export function TermsOfServicePage() {
  return (
    <LegalShell
      title="Ketentuan Layanan"
      intro="Ketentuan ini mengatur penggunaan platform JSHOWMANAGEMENT oleh Anda sebagai pengguna. Dengan membuat akun atau menggunakan layanan, Anda menyetujui ketentuan berikut secara keseluruhan."
      sections={[
        {
          heading: 'Layanan',
          paragraphs: [
            'JSHOWMANAGEMENT menyediakan perangkat lunak manajemen pertunjukan berbasis web dan aplikasi desktop, termasuk editor rundown, pengendalian showtime, mode prompter, stage monitor, kolaborasi kru, serta integrasi perangkat eksternal seperti Resolume Arena melalui OSC.',
            'Kami dapat menambah, mengubah, atau menghentikan fitur dari waktu ke waktu. Perubahan yang material akan diupayakan untuk diumumkan sebelumnya melalui aplikasi atau halaman ini.',
          ],
        },
        {
          heading: 'Akun dan tanggung jawab pengguna',
          paragraphs: [
            'Anda bertanggung jawab atas kerahasiaan kredensial akun dan atas seluruh aktivitas yang terjadi melalui akun Anda. Pastikan informasi akun Anda akurat dan mutakhir.',
            'Anda dilarang menggunakan layanan untuk tujuan melawan hukum, mengganggu ketersediaan layanan, mencoba memperoleh akses tidak sah ke sistem kami, atau melanggar hak pihak lain, termasuk hak atas kekayaan intelektual.',
          ],
        },
        {
          heading: 'Langganan dan pembayaran',
          paragraphs: [
            'Fitur berbayar disediakan melalui langganan bulanan dengan harga yang ditampilkan pada halaman harga dan checkout. Pembayaran diproses oleh Midtrans melalui virtual account bank (BRI, BNI, Mandiri, BSI) dan QRIS dengan sumber dana GoPay.',
            'Masa aktif langganan dihitung sejak pembayaran terkonfirmasi dan bertambah dari sisa masa aktif yang berjalan apabila Anda memperpanjang sebelum habis. Harga dapat berubah di awal periode berikutnya; perubahan tidak berlaku retroaktif terhadap periode yang sudah dibayar.',
            'Kode diskon dapat digunakan sesuai syarat yang berlaku pada kode tersebut (periode, kuota, dan nominal minimal). Kode yang telah melampaui kuota atau masa berlakunya tidak dapat dipakai kembali.',
          ],
        },
        {
          heading: 'Pembatalan dan pengembalian dana',
          paragraphs: [
            'Anda dapat tidak memperpanjang langganan kapan saja; akses berbayar tetap berlaku hingga akhir periode yang telah dibayar. Pembatalan langganan tidak menghentikan periode berjalan secara otomatis.',
            'Pengembalian dana, bila memenuhi syarat, diproses mengikuti kebijakan Midtrans dan ketentuan perundang-undangan yang berlaku. Biaya yang telah terpakai untuk periode berjalan pada umumnya tidak dapat dikembalikan, kecuali diwajibkan oleh hukum.',
          ],
        },
        {
          heading: 'Konten pengguna',
          paragraphs: [
            'Rundown, teks, dan materi lain yang Anda masukkan adalah milik Anda. Anda memberikan kepada kami lisensi terbatas semata untuk menyimpan, menampilkan, dan mengirimkan konten tersebut demi menjalankan layanan untuk Anda.',
            'Anda bertanggung jawab memastikan konten Anda tidak melanggar hak pihak lain. Kami dapat menghapus konten yang melanggar ketentuan ini setelah pemberitahuan yang wajar.',
          ],
        },
        {
          heading: 'Ketersediaan dan batas tanggung jawab',
          paragraphs: [
            'Layanan disediakan sebagaimana adanya. Kami berupaya menjaga ketersediaan yang tinggi, namun tidak menjamin layanan bebas gangguan setiap saat, termasuk gangguan pada jaringan, penyedia pembayaran, atau perangkat pihak ketiga yang Anda operasikan (misalnya Resolume Arena, PowerPoint, atau peramban).',
            'Sejauh diizinkan hukum, JSHOWMANAGEMENT tidak bertanggung jawab atas kerugian tidak langsung yang timbul dari penggunaan atau ketidakmampuan menggunakan layanan.',
          ],
        },
        {
          heading: 'Perubahan ketentuan',
          paragraphs: [
            'Kami dapat memperbarui ketentuan ini dari waktu ke waktu. Versi terbaru berlaku sejak dipublikasikan di halaman ini. Penggunaan layanan yang berkelanjutan setelah perubahan berarti Anda menerima ketentuan yang diperbarui.',
          ],
        },
        {
          heading: 'Kontak',
          paragraphs: [
            'Pertanyaan mengenai ketentuan ini dapat disampaikan melalui halaman Kontak atau email halo@jshow.my.id. Ketentuan ini tunduk pada hukum Republik Indonesia.',
          ],
        },
      ]}
    />
  );
}
