import { ArrowLeft, Download, FileBarChart2, FileSpreadsheet, FileText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { RundownGoneState } from '@/components/RundownGoneState';
import { api, apiErrorCode, apiErrorMessage } from '@/lib/api';
import type { Report } from '@/lib/types';
import { cn, formatDateTime, formatDuration } from '@/lib/utils';

/** Human-readable duration for exports: "45 detik", "2 menit", "1 jam 15 menit". */
function humanDuration(totalSec: number | null): string {
  if (totalSec === null) return '—';
  const sign = totalSec < 0 ? '-' : '';
  const abs = Math.abs(Math.round(totalSec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  if (h > 0) return `${sign}${h} jam${m > 0 ? ` ${m} menit` : ''}`;
  if (m > 0) return `${sign}${m} menit${s > 0 ? ` ${s} detik` : ''}`;
  return `${sign}${s} detik`;
}

function driftLabel(drift: number | null): { text: string; className: string } {
  if (drift === null) return { text: '—', className: 'text-muted-foreground' };
  if (drift === 0) return { text: 'tepat', className: 'text-success' };
  if (drift > 0) return { text: `telat ${formatDuration(drift)}`, className: 'text-destructive' };
  return { text: `cepat ${formatDuration(-drift)}`, className: 'text-info' };
}

export function ReportPage() {
  const { id } = useParams();
  const rundownId = Number(id);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    api
      .get<Report>(`/rundowns/${rundownId}/report`)
      .then((r) => alive && setReport(r.data))
      .catch((err) => {
        if (!alive) return;
        setError(apiErrorMessage(err, 'Gagal memuat laporan.'));
        setErrorCode(apiErrorCode(err));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [rundownId]);

  const exportCsv = () => {
    if (!report) return;
    const esc = (v: string | number | null) => {
      const s = v === null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const lines = [
      ['Posisi', 'Segmen', 'Terjadwal (detik)', 'Aktual (detik)', 'Jeda/HOLD (detik)', 'Drift (detik)', 'Percobaan', 'Mulai aktual', 'Selesai aktual'].join(','),
      ...report.segments.map((s) =>
        [s.position + 1, s.title, s.scheduledSec, s.actualSec ?? '', s.pauseSec, s.driftSec ?? '', s.attempts, s.startedAt ?? '', s.endedAt ?? '']
          .map(esc)
          .join(','),
      ),
      '',
      ['TOTAL', '', report.totals.scheduledSec, report.totals.actualSec ?? '', report.totals.pauseSec, report.totals.driftSec ?? '', '', '', ''].map(esc).join(','),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `show-report-${rundownId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('CSV laporan diunduh');
  };

  const exportExcel = async () => {
    if (!report) return;
    try {
      const XLSX = await import('xlsx');
      const rows: unknown[][] = [
        ['LAPORAN SHOW — JSHOWMANAGEMENT'],
        [`Rundown: ${report.title}`],
        [`Sesi mulai: ${report.startedAt ? formatDateTime(report.startedAt) : 'Belum ada sesi'}`],
        [`Status: ${report.status}`],
        [],
        ['Posisi', 'Segmen', 'Terjadwal', 'Aktual', 'Jeda/HOLD', 'Selisih', 'Percobaan', 'Mulai aktual', 'Selesai aktual'],
        ...report.segments.map((s) => [
          s.position + 1,
          s.title,
          humanDuration(s.scheduledSec),
          s.actualSec === null ? '—' : humanDuration(s.actualSec),
          s.pauseSec ? humanDuration(s.pauseSec) : '—',
          s.driftSec === null ? '—' : humanDuration(s.driftSec),
          s.attempts,
          s.startedAt ? formatDateTime(s.startedAt) : 'Belum jalan',
          s.endedAt ? formatDateTime(s.endedAt) : '',
        ]),
        [],
        [
          'TOTAL',
          '',
          humanDuration(report.totals.scheduledSec),
          report.totals.actualSec === null ? '—' : humanDuration(report.totals.actualSec),
          humanDuration(report.totals.pauseSec),
          report.totals.driftSec === null ? '—' : humanDuration(report.totals.driftSec),
          '',
          '',
          '',
        ],
      ];
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 8 }, { wch: 34 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 16 }, { wch: 10 }, { wch: 22 }, { wch: 22 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Laporan Show');
      XLSX.writeFile(wb, `laporan-show-${rundownId}.xlsx`);
      toast.success('Excel laporan diunduh');
    } catch {
      toast.error('Gagal membuat Excel laporan.');
    }
  };

  const exportPdf = async () => {
    if (!report) return;
    try {
      const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
      const doc = await PDFDocument.create();
      const regular = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);
      let logo: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
      try {
        const res = await fetch('/logo.png');
        if (res.ok) logo = await doc.embedPng(await res.arrayBuffer());
      } catch {
        logo = null;
      }
      const W = 595;
      const H = 842;
      const M = 42;
      const ink = rgb(0.09, 0.09, 0.11);
      const gray = rgb(0.38, 0.38, 0.42);
      const orange = rgb(1, 0.42, 0);
      const pages: ReturnType<typeof doc.addPage>[] = [];
      let page = doc.addPage([W, H]);
      pages.push(page);
      let y = H - M;
      // Header on page 1
      if (logo) {
        const scale = 52 / logo.height;
        const w = logo.width * scale;
        const h = logo.height * scale;
        page.drawImage(logo, { x: M, y: y - h, width: w, height: h });
      }
      const tx = logo ? M + 64 : M;
      page.drawText('JSHOWMANAGEMENT', { x: tx, y: y - 18, size: 19, font: bold, color: ink });
      page.drawText(report.title, { x: tx, y: y - 40, size: 13, font: regular, color: gray });
      y -= 92;
      page.drawText('LAPORAN SHOW', { x: M, y, size: 15, font: bold, color: ink });
      y -= 20;
      const meta = [
        `Sesi mulai: ${report.startedAt ? formatDateTime(report.startedAt) : 'Belum ada sesi'} · Status: ${report.status} · Total segmen: ${report.segments.length}`,
        `Total terjadwal: ${humanDuration(report.totals.scheduledSec)} · Total aktual: ${report.totals.actualSec === null ? '—' : humanDuration(report.totals.actualSec)} · Total HOLD: ${humanDuration(report.totals.pauseSec)} · Selisih akhir: ${driftLabel(report.totals.driftSec).text}`,
      ];
      for (const line of meta) {
        page.drawText(line, { x: M, y, size: 10, font: regular, color: gray });
        y -= 16;
      }
      y -= 8;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.4, color: orange });
      y -= 24;
      const cols = [
        { label: 'Pos', x: M, w: 30 },
        { label: 'Segmen', x: M + 34, w: 196 },
        { label: 'Terjadwal', x: M + 234, w: 82 },
        { label: 'Aktual', x: M + 318, w: 78 },
        { label: 'HOLD', x: M + 398, w: 62 },
        { label: 'Selisih', x: M + 462, w: 60 },
      ];
      const drawHead = () => {
        for (const c of cols) page.drawText(c.label.toUpperCase(), { x: c.x, y, size: 9, font: bold, color: gray });
        y -= 8;
        page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rgb(0.75, 0.75, 0.78) });
        y -= 16;
      };
      drawHead();
      for (const s of report.segments) {
        if (y < 64) {
          page = doc.addPage([W, H]);
          pages.push(page);
          y = H - M;
          drawHead();
        }
        const vals = [
          String(s.position + 1),
          s.title.length > 42 ? `${s.title.slice(0, 41)}…` : s.title,
          humanDuration(s.scheduledSec),
          s.actualSec === null ? '—' : humanDuration(s.actualSec),
          s.pauseSec ? humanDuration(s.pauseSec) : '—',
          s.driftSec === null ? '—' : humanDuration(s.driftSec),
        ];
        cols.forEach((c, i) => {
          page.drawText(vals[i] ?? '', { x: c.x, y, size: 10, font: i === 1 ? bold : regular, color: ink });
        });
        y -= 18;
      }
      y -= 6;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1.2, color: orange });
      y -= 20;
      const totalLine = `TOTAL — Terjadwal: ${humanDuration(report.totals.scheduledSec)} · Aktual: ${report.totals.actualSec === null ? '—' : humanDuration(report.totals.actualSec)} · HOLD: ${humanDuration(report.totals.pauseSec)} · Selisih: ${driftLabel(report.totals.driftSec).text}`;
      page.drawText(totalLine, { x: M, y, size: 10.5, font: bold, color: ink });
      pages.forEach((p, idx) => {
        p.drawText(`JSHOWMANAGEMENT · Laporan show — Halaman ${idx + 1} dari ${pages.length}`, {
          x: M,
          y: 28,
          size: 8.5,
          font: regular,
          color: gray,
        });
      });
      const bytes = await doc.save();
      const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `laporan-show-${rundownId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('PDF laporan diunduh');
    } catch {
      toast.error('Gagal membuat PDF laporan.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (errorCode === 'RUNDOWN_NOT_FOUND') return <RundownGoneState />;

  if (error || !report) {
    return (
      <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm" role="alert">
        {error ?? 'Laporan tidak ditemukan.'}
      </div>
    );
  }

  const drift = driftLabel(report.totals.driftSec);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Link to={`/app/rundowns/${rundownId}/showtime`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Showtime
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 font-display text-2xl font-bold tracking-tight">
            <FileBarChart2 className="h-6 w-6 text-primary" /> Laporan show
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {report.title} · {report.startedAt ? formatDateTime(report.startedAt) : 'Belum ada sesi'}
          </p>
        </div>
        <Badge variant={report.status === 'finished' ? 'success' : report.status === 'running' ? 'live' : 'secondary'}>{report.status}</Badge>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportCsv} disabled={!report.segments.length}>
            <Download /> Ekspor CSV
          </Button>
          <Button variant="outline" onClick={() => void exportExcel()} disabled={!report.segments.length}>
            <FileSpreadsheet /> Ekspor Excel
          </Button>
          <Button onClick={() => void exportPdf()} disabled={!report.segments.length}>
            <FileText /> Ekspor PDF
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: 'Total terjadwal', value: formatDuration(report.totals.scheduledSec) },
          { label: 'Total aktual', value: report.totals.actualSec === null ? '—' : formatDuration(report.totals.actualSec) },
          { label: 'Total HOLD', value: formatDuration(report.totals.pauseSec) },
          { label: 'Selisih akhir', value: drift.text },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="pt-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{s.label}</p>
              <p className={cn('mt-1.5 font-display text-2xl font-bold', s.label === 'Selisih akhir' ? drift.className : undefined)}>{s.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Perbandingan terjadwal vs aktual</CardTitle>
        </CardHeader>
        <CardContent>
          {report.segments.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Rundown ini belum punya segmen, jadi belum ada yang bisa dilaporkan.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="py-2.5 pr-3 font-semibold">#</th>
                    <th className="py-2.5 pr-3 font-semibold">Segmen</th>
                    <th className="py-2.5 pr-3 font-semibold">Terjadwal</th>
                    <th className="py-2.5 pr-3 font-semibold">Aktual</th>
                    <th className="py-2.5 pr-3 font-semibold">HOLD</th>
                    <th className="py-2.5 pr-3 font-semibold">Selisih</th>
                    <th className="py-2.5 font-semibold">Waktu aktual</th>
                  </tr>
                </thead>
                <tbody>
                  {report.segments.map((s) => {
                    const d = driftLabel(s.driftSec);
                    return (
                      <tr key={s.segmentId} className="border-b border-border/60 last:border-0">
                        <td className="py-3 pr-3 font-mono text-muted-foreground">{s.position + 1}</td>
                        <td className="py-3 pr-3 font-medium">{s.title}</td>
                        <td className="py-3 pr-3 font-mono tabular-nums">{formatDuration(s.scheduledSec)}</td>
                        <td className="py-3 pr-3 font-mono tabular-nums">{s.actualSec === null ? '—' : formatDuration(s.actualSec)}</td>
                        <td className="py-3 pr-3 font-mono tabular-nums text-muted-foreground">{s.pauseSec ? formatDuration(s.pauseSec) : '—'}</td>
                        <td className={cn('py-3 pr-3 font-semibold', d.className)}>{d.text}</td>
                        <td className="py-3 text-xs text-muted-foreground">
                          {s.startedAt ? `${formatDateTime(s.startedAt)} → ${s.endedAt ? formatDateTime(s.endedAt) : '…'}` : 'Belum jalan'}
                          {s.attempts > 1 ? ` · ${s.attempts}× tampil` : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {report.totals.actualSec === null && report.segments.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">Kolom aktual terisi setelah show dijalankan dan segmennya dilewati/dihentikan.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
