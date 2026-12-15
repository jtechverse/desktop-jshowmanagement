import { ArrowLeft, Download, FileBarChart2 } from 'lucide-react';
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
        <Button variant="outline" onClick={exportCsv} disabled={!report.segments.length}>
          <Download /> Ekspor CSV
        </Button>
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
