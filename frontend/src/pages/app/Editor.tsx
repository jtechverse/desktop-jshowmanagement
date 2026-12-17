import * as Tabs from '@radix-ui/react-tabs';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FileUp,
  Link2,
  ExternalLink,
  MonitorSmartphone,
  Play,
  Plus,
  Radio,
  Save,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { RundownGoneState } from '@/components/RundownGoneState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldError, Skeleton, Spinner } from '@/components/ui/feedback';
import { Input, Label, Textarea } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, API_BASE_URL, apiErrorCode, apiErrorMessage } from '@/lib/api';
import { copyText, outputWebUrl, stageMonitorUrl } from '@/lib/monitor';
import { useAuthStore } from '@/stores/auth';
import type {
  CrewMember,
  OutputToken,
  PipPosition,
  MonitorDisplayMode,
  PresentationCurrent,
  PresentationMode,
  RundownDetail,
  Segment,
  UserSearchResult,
} from '@/lib/types';
import { cn, formatDurationShort, formatDuration } from '@/lib/utils';

interface SegmentForm {
  title: string;
  minutes: string;
  seconds: string;
  category: string;
  pic: string;
  notes: string;
  avNotes: string;
  prompterText: string;
}

const EMPTY_FORM: SegmentForm = {
  title: '',
  minutes: '5',
  seconds: '0',
  category: '',
  pic: '',
  notes: '',
  avNotes: '',
  prompterText: '',
};

/** Absolute stage-monitor URL for copying/opening (stage-monitor subdomain in production). */
const monitorUrl = stageMonitorUrl;

function parseCsvDuration(raw: string): number | null {
  const v = raw.trim();
  if (/^\d+$/.test(v)) return Number(v);
  const m = v.match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return null;
}

export function EditorPage() {
  const { id } = useParams();
  const rundownId = Number(id);
  const navigate = useNavigate();
  const currentUser = useAuthStore((s) => s.user);
  const [detail, setDetail] = useState<RundownDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorCode, setLoadErrorCode] = useState<string | undefined>(undefined);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const [form, setForm] = useState<SegmentForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [savingSeg, setSavingSeg] = useState(false);
  const [segError, setSegError] = useState<string | null>(null);
  const [busySegId, setBusySegId] = useState<number | null>(null);
  const [deleteSeg, setDeleteSeg] = useState<Segment | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('crew');
  const [inviting, setInviting] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<UserSearchResult[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [invitingUserId, setInvitingUserId] = useState<number | null>(null);
  const [removeCrew, setRemoveCrew] = useState<CrewMember | null>(null);

  const [outputs, setOutputs] = useState<OutputToken[]>([]);
  const [outputName, setOutputName] = useState('');
  const [creatingOutput, setCreatingOutput] = useState(false);
  const [createdOutput, setCreatedOutput] = useState<OutputToken | null>(null);
  const [revokeOutput, setRevokeOutput] = useState<OutputToken | null>(null);
  const [removeOutput, setRemoveOutput] = useState<OutputToken | null>(null);
  const [livePres, setLivePres] = useState<PresentationCurrent | null>(null);
  const [liveFrameUrl, setLiveFrameUrl] = useState<string | null>(null);
  const liveSeqRef = useRef(0);
  const liveFrameUrlRef = useRef<string | null>(null);

  // Debounced user-directory search for inviting by username display name.
  useEffect(() => {
    const q = userQuery.trim();
    if (q.length < 2) {
      setUserResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setSearchingUsers(true);
      try {
        const res = await api.get<UserSearchResult[]>('/users/search', {
          params: { q, rundownId, limit: 10 },
        });
        setUserResults(res.data);
      } catch {
        setUserResults([]);
      } finally {
        setSearchingUsers(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [userQuery, rundownId]);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [runProblems, setRunProblems] = useState<string[] | null>(null);
  const [runBusy, setRunBusy] = useState(false);
  const [runningSessionId, setRunningSessionId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<RundownDetail>(`/rundowns/${rundownId}`);
      setDetail(res.data);
      setTitleDraft(res.data.title);
      setLoadError(null);
      setLoadErrorCode(undefined);
      return res.data;
    } catch (err) {
      setLoadError(apiErrorMessage(err, 'Gagal memuat rundown.'));
      setLoadErrorCode(apiErrorCode(err));
      // Deleted (possibly while this screen was open): drop stale detail so
      // the dedicated "sudah dihapus" state replaces the editor entirely.
      if (apiErrorCode(err) === 'RUNDOWN_NOT_FOUND') setDetail(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [rundownId]);

  const loadRunCheck = useCallback(async () => {
    try {
      const res = await api.get<{ runningSessionId: number | null }>(`/rundowns/${rundownId}/run-check`);
      setRunningSessionId(res.data.runningSessionId);
    } catch {
      setRunningSessionId(null);
    }
  }, [rundownId]);

  const loadOutputs = useCallback(async () => {
    try {
      const res = await api.get<OutputToken[]>(`/rundowns/${rundownId}/outputs`);
      setOutputs(res.data);
    } catch {
      setOutputs([]);
    }
  }, [rundownId]);

  useEffect(() => {
    void load();
    void loadRunCheck();
    void loadOutputs();
  }, [load, loadRunCheck, loadOutputs]);

  // Live presentation preview for the Stage Monitor tab: poll the current
  // presentation meta and refresh the frame image only when its seq changes.
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await api.get<PresentationCurrent>(`/rundowns/${rundownId}/presentations/current`);
        if (!alive) return;
        setLivePres(res.data);
        if (!res.data.presentation || !res.data.hasFrame) {
          if (liveFrameUrlRef.current) {
            URL.revokeObjectURL(liveFrameUrlRef.current);
            liveFrameUrlRef.current = null;
          }
          setLiveFrameUrl(null);
          return;
        }
        if (res.data.frameSeq !== liveSeqRef.current) {
          liveSeqRef.current = res.data.frameSeq;
          const blobRes = await api.get<Blob>(`/rundowns/${rundownId}/presentations/current/frame`, {
            responseType: 'blob',
          });
          if (!alive) return;
          const url = URL.createObjectURL(blobRes.data);
          if (liveFrameUrlRef.current) URL.revokeObjectURL(liveFrameUrlRef.current);
          liveFrameUrlRef.current = url;
          setLiveFrameUrl(url);
        }
      } catch {
        // Tab preview is best-effort; stage monitors use the socket path.
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 5_000);
    return () => {
      alive = false;
      clearInterval(t);
      if (liveFrameUrlRef.current) URL.revokeObjectURL(liveFrameUrlRef.current);
    };
  }, [rundownId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!detail) {
    if (loadErrorCode === 'RUNDOWN_NOT_FOUND') return <RundownGoneState />;
    return (
      <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-5 text-sm" role="alert">
        {loadError ?? 'Rundown tidak ditemukan.'}{' '}
        <Link to="/app" className="text-primary hover:underline">
          Kembali ke dashboard
        </Link>
      </div>
    );
  }

  const canEdit = detail.myRole === 'owner' || detail.myRole === 'manager';
  const isOwner = detail.myRole === 'owner';
  const segments = detail.segments;

  const saveTitle = async () => {
    setSavingTitle(true);
    try {
      await api.patch(`/rundowns/${rundownId}`, { title: titleDraft.trim() });
      toast.success('Judul tersimpan');
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menyimpan judul.'));
    } finally {
      setSavingTitle(false);
    }
  };

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setSegError(null);
  };

  const startEdit = (s: Segment) => {
    setEditingId(s.id);
    setSegError(null);
    setForm({
      title: s.title,
      minutes: String(Math.floor(s.durationSec / 60)),
      seconds: String(s.durationSec % 60),
      category: s.category ?? '',
      pic: s.pic ?? '',
      notes: s.notes ?? '',
      avNotes: s.avNotes ?? '',
      prompterText: s.prompterText ?? '',
    });
  };

  const submitSegment = async (e: FormEvent) => {
    e.preventDefault();
    setSegError(null);
    const durationSec = Number(form.minutes || 0) * 60 + Number(form.seconds || 0);
    if (!form.title.trim()) return setSegError('Judul segmen wajib diisi.');
    if (!Number.isFinite(durationSec) || durationSec < 1) return setSegError('Durasi minimal 1 detik.');
    const payload = {
      title: form.title.trim(),
      durationSec,
      category: form.category.trim() || null,
      pic: form.pic.trim() || null,
      notes: form.notes || null,
      avNotes: form.avNotes || null,
      prompterText: form.prompterText || null,
    };
    setSavingSeg(true);
    try {
      if (editingId) {
        await api.patch(`/rundowns/${rundownId}/segments/${editingId}`, payload);
        toast.success('Segmen diperbarui');
      } else {
        await api.post(`/rundowns/${rundownId}/segments`, payload);
        toast.success('Segmen ditambahkan');
      }
      resetForm();
      void load();
    } catch (err) {
      setSegError(apiErrorMessage(err, 'Gagal menyimpan segmen.'));
    } finally {
      setSavingSeg(false);
    }
  };

  const moveSegment = async (s: Segment, dir: -1 | 1) => {
    const idx = segments.findIndex((x) => x.id === s.id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= segments.length) return;
    setBusySegId(s.id);
    try {
      await api.post(`/rundowns/${rundownId}/segments/${s.id}/move`, { toPosition: to });
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal memindahkan segmen.'));
    } finally {
      setBusySegId(null);
    }
  };

  const duplicateSegment = async (s: Segment) => {
    setBusySegId(s.id);
    try {
      await api.post(`/rundowns/${rundownId}/segments/${s.id}/duplicate`);
      toast.success('Segmen diduplikasi');
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menduplikasi segmen.'));
    } finally {
      setBusySegId(null);
    }
  };

  const confirmDeleteSegment = async () => {
    if (!deleteSeg) return;
    setBusySegId(deleteSeg.id);
    try {
      await api.delete(`/rundowns/${rundownId}/segments/${deleteSeg.id}`);
      toast.success('Segmen dihapus');
      setDeleteSeg(null);
      if (editingId === deleteSeg.id) resetForm();
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghapus segmen.'));
    } finally {
      setBusySegId(null);
    }
  };

  const submitImport = async () => {
    setImportError(null);
    const lines = importText.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return setImportError('Tempel minimal satu baris CSV.');
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < lines.length; i++) {
      const parts = lines[i]!.split(',').map((p) => p.trim());
      const [segTitle, durRaw, category, pic] = parts;
      const durationSec = durRaw ? parseCsvDuration(durRaw) : null;
      if (!segTitle || durationSec === null || durationSec < 1) {
        return setImportError(`Baris ${i + 1} tidak valid. Format: Judul, durasi (detik atau m:ss), kategori, PIC`);
      }
      rows.push({ title: segTitle, durationSec, category: category || null, pic: pic || null });
    }
    setImporting(true);
    try {
      const res = await api.post(`/rundowns/${rundownId}/segments/import`, { rows });
      toast.success(`${res.data.imported} segmen diimpor`);
      setImportOpen(false);
      setImportText('');
      void load();
    } catch (err) {
      setImportError(apiErrorMessage(err, 'Impor gagal.'));
    } finally {
      setImporting(false);
    }
  };

  /** Excel duration cell: seconds number, m:ss / h:mm:ss text, or an
   *  Excel time fraction (5:00 stored as a time value). */
  const parseExcelDuration = (cell: unknown): number | null => {
    if (typeof cell === 'number' && Number.isFinite(cell)) {
      // Excel time fractions are day-based: 0.00347 = 5 minutes.
      if (cell > 0 && cell < 1) return Math.round(cell * 86400);
      return Math.trunc(cell);
    }
    if (cell instanceof Date) {
      return cell.getUTCHours() * 3600 + cell.getUTCMinutes() * 60 + cell.getUTCSeconds();
    }
    if (typeof cell === 'string') {
      const direct = parseCsvDuration(cell);
      if (direct !== null) return direct;
      const hms = cell.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})$/);
      if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    }
    return null;
  };

  const downloadImportTemplate = async () => {
    try {
      const XLSX = await import('xlsx');
      const headers = [
        'Judul Segmen',
        'Durasi (detik atau m:ss)',
        'Kategori',
        'PIC',
        'Teks Prompter (Cue MC)',
        'Catatan Produksi',
        'Catatan Teknis (Videotron & Lighting)',
      ];
      const contoh: unknown[][] = [
        ['Opening & Sambutan', 300, 'MC', 'Andini', 'Selamat datang para hadirin sekalian...', 'Siapkan LED backdrop opening', 'Fade in lighting panggung utama'],
        ['Keynote Speaker', '20:00', 'Speaker', 'Budi Santoso', 'Sambut pembicara kita...', '', 'Sorot fokus ke pembicara'],
        ['Awarding', 600, 'MC', '', '', 'Siapkan piala di meja awarding', ''],
      ];
      const ws = XLSX.utils.aoa_to_sheet([headers, ...contoh]);
      ws['!cols'] = [{ wch: 28 }, { wch: 24 }, { wch: 14 }, { wch: 18 }, { wch: 36 }, { wch: 32 }, { wch: 38 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Segmen');
      const petunjuk = XLSX.utils.aoa_to_sheet([
        ['PETUNJUK IMPOR SEGMEN'],
        [''],
        ['1. Isi data mulai baris ke-2 pada sheet "Segmen". Baris judul (header) jangan dihapus.'],
        ['2. Durasi boleh angka detik (600) atau format menit:detik (10:00).'],
        ['3. Kolom Teks Prompter, Catatan Produksi, dan Catatan Teknis boleh dikosongkan.'],
        ['4. Setiap baris menjadi satu segmen yang ditambahkan di akhir rundown.'],
        ['5. Baris dengan judul kosong atau durasi tidak valid akan menggagalkan impor — perbaiki dulu.'],
      ]);
      petunjuk['!cols'] = [{ wch: 100 }];
      XLSX.utils.book_append_sheet(wb, petunjuk, 'Petunjuk');
      XLSX.writeFile(wb, 'template-import-segmen.xlsx');
      toast.success('Template impor Excel diunduh');
    } catch {
      toast.error('Gagal membuat template Excel.');
    }
  };

  const importExcelFile = async (file: File) => {
    setImportError(null);
    setImporting(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0] ?? ''];
      if (!ws) throw new Error('File Excel tidak memiliki sheet data.');
      const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' });
      const head = (grid[0] ?? []).map((c) => String(c).trim().toLowerCase());
      const col = (...names: string[]) => head.findIndex((h) => names.some((n) => h.includes(n)));
      let cTitle = col('judul', 'segmen', 'segment', 'title');
      let cDur = col('durasi', 'duration');
      let cCat = col('kategori', 'category');
      let cPic = col('pic', 'penanggung');
      let cPrompter = col('prompter', 'cue');
      let cNotes = col('catatan produksi');
      let cAv = col('teknis', 'videotron', 'lighting');
      if (cTitle < 0 || cDur < 0) {
        // No recognizable header: fall back to the template column order
        // and treat the first row as data when it does not look like one.
        cTitle = 0; cDur = 1; cCat = 2; cPic = 3; cPrompter = 4; cNotes = 5; cAv = 6;
      }
      const hasHeader = cTitle === head.findIndex((h) => h.includes('judul') || h.includes('segmen') || h.includes('title'));
      const rows: Array<Record<string, unknown>> = [];
      for (let i = hasHeader ? 1 : 0; i < grid.length; i++) {
        const cells = grid[i] ?? [];
        const title = String(cells[cTitle] ?? '').trim();
        if (!title) continue;
        const durationSec = parseExcelDuration(cells[cDur]);
        if (durationSec === null || durationSec < 1) {
          throw new Error(`Baris ${i + 1} (${title}) tidak valid: durasi harus angka detik atau format m:ss.`);
        }
        const text = (idx: number) => {
          const v = idx >= 0 ? String(cells[idx] ?? '').trim() : '';
          return v || null;
        };
        rows.push({
          title,
          durationSec,
          category: text(cCat),
          pic: text(cPic),
          prompterText: text(cPrompter),
          notes: text(cNotes),
          avNotes: text(cAv),
        });
      }
      if (!rows.length) throw new Error('Tidak ada baris segmen yang bisa diimpor. Unduh template dan isi dengan benar.');
      const res = await api.post(`/rundowns/${rundownId}/segments/import`, { rows });
      toast.success(`${res.data.imported} segmen diimpor dari Excel`);
      setImportOpen(false);
      void load();
    } catch (err) {
      setImportError(err instanceof Error && !(err as { response?: unknown }).response ? err.message : apiErrorMessage(err, 'Impor Excel gagal.'));
    } finally {
      setImporting(false);
    }
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    if (currentUser && inviteEmail.trim().toLowerCase() === currentUser.email.toLowerCase()) {
      toast.error('Ini email akun kamu sendiri. Cari pengguna lain lewat pencarian username di atas.');
      return;
    }
    setInviting(true);
    try {
      await api.post(`/rundowns/${rundownId}/crew`, { email: inviteEmail.trim(), role: inviteRole });
      toast.success('Undangan terkirim. Kru harus menerima undangan setelah masuk.');
      setInviteEmail('');
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengundang kru.'));
    } finally {
      setInviting(false);
    }
  };

  const inviteByUser = async (user: UserSearchResult) => {
    setInvitingUserId(user.id);
    try {
      await api.post(`/rundowns/${rundownId}/crew`, { userId: user.id, role: inviteRole });
      toast.success(`Undangan terkirim ke ${user.name}`);
      setUserQuery('');
      setUserResults([]);
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengundang pengguna.'));
    } finally {
      setInvitingUserId(null);
    }
  };

  const changeRole = async (member: CrewMember, role: string) => {
    try {
      await api.patch(`/rundowns/${rundownId}/crew/${member.id}`, { role });
      toast.success('Peran kru diperbarui');
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mengubah peran.'));
    }
  };

  const confirmRemoveCrew = async () => {
    if (!removeCrew) return;
    try {
      await api.delete(`/rundowns/${rundownId}/crew/${removeCrew.id}`);
      toast.success('Kru dihapus dari rundown');
      setRemoveCrew(null);
      void load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghapus kru.'));
    }
  };

  const createOutput = async () => {
    setCreatingOutput(true);
    try {
      const res = await api.post<OutputToken>(`/rundowns/${rundownId}/outputs`, {
        name: outputName.trim() || null,
      });
      setCreatedOutput(res.data);
      setOutputName('');
      void loadOutputs();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal membuat link monitor.'));
    } finally {
      setCreatingOutput(false);
    }
  };

  const updateOutputSettings = async (
    o: OutputToken,
    patch: {
      mode?: MonitorDisplayMode;
      pipPosition?: PipPosition;
      overlayPrompter?: boolean;
      overlayProdNotes?: boolean;
      overlayTechNotes?: boolean;
    },
  ) => {
    try {
      await api.patch(`/rundowns/${rundownId}/outputs/${o.id}/presentation`, patch);
      toast.success('Pengaturan stage monitor disimpan');
      void loadOutputs();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menyimpan pengaturan monitor.'));
    }
  };

  const confirmRevokeOutput = async () => {
    if (!revokeOutput) return;
    try {
      await api.delete(`/rundowns/${rundownId}/outputs/${revokeOutput.id}`);
      toast.success('Link monitor dicabut');
      setRevokeOutput(null);
      void loadOutputs();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal mencabut link monitor.'));
    }
  };

  const confirmRemoveOutput = async () => {
    if (!removeOutput) return;
    try {
      await api.delete(`/rundowns/${rundownId}/outputs/${removeOutput.id}/permanent`);
      toast.success('Stage monitor dihapus permanen');
      setRemoveOutput(null);
      void loadOutputs();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Gagal menghapus stage monitor.'));
    }
  };

  const attemptStart = async () => {
    // A live session already exists: joining it is always allowed — never
    // block the manager from entering the running show.
    if (runningSessionId) {
      navigate(`/app/rundowns/${rundownId}/showtime`);
      return;
    }
    setRunBusy(true);
    try {
      const check = await api.get<{ ok: boolean; problems: string[] }>(`/rundowns/${rundownId}/run-check`);
      if (!check.data.ok) {
        if (check.data.problems.includes('ALREADY_RUNNING')) {
          toast.info('Show sedang berjalan — masuk ke sesi live.');
          navigate(`/app/rundowns/${rundownId}/showtime`);
          return;
        }
        setRunProblems(check.data.problems);
        return;
      }
      await api.post(`/rundowns/${rundownId}/run/start`);
      toast.success('Show dimulai');
      navigate(`/app/rundowns/${rundownId}/showtime`);
    } catch (err) {
      if (apiErrorCode(err) === 'ALREADY_RUNNING' || apiErrorCode(err) === 'SESSION_ALREADY_ACTIVE') {
        navigate(`/app/rundowns/${rundownId}/showtime`);
        return;
      }
      toast.error(apiErrorMessage(err, 'Gagal memulai show.'));
    } finally {
      setRunBusy(false);
    }
  };

  const problemLabel = (code: string) =>
    code === 'NO_SEGMENTS' ? 'Rundown belum punya segmen.' : code === 'ALREADY_RUNNING' ? 'Show lain sedang berjalan untuk rundown ini.' : code;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          {canEdit ? (
            <div className="flex max-w-xl items-center gap-2">
              <label className="sr-only" htmlFor="rundown-title">Judul rundown</label>
              <Input
                id="rundown-title"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                className="h-11 font-display text-lg font-bold"
                maxLength={200}
              />
              <Button variant="secondary" size="icon" onClick={() => void saveTitle()} disabled={savingTitle || titleDraft.trim() === detail.title} aria-label="Simpan judul">
                {savingTitle ? <Spinner /> : <Save />}
              </Button>
            </div>
          ) : (
            <h1 className="truncate font-display text-2xl font-bold">{detail.title}</h1>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge variant="outline">{detail.myRole}</Badge>
            <span>{segments.length} segmen</span>
            <span aria-hidden>·</span>
            <span>Total {formatDurationShort(detail.totalDurationSec ?? 0)}</span>
            {runningSessionId && (
              <Badge variant="live" className="animate-pulse">
                <Radio className="h-3 w-3" /> LIVE
              </Badge>
            )}
          </div>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => { setImportOpen(true); setImportError(null); }}>
              <Upload /> Impor CSV
            </Button>
            <Button onClick={() => void attemptStart()} disabled={runBusy}>
              {runBusy ? <Spinner /> : <Play />} {runningSessionId ? 'Masuk show live' : 'Mulai show'}
            </Button>
          </div>
        )}
      </div>

      <Tabs.Root defaultValue="segments" className="w-full">
        <Tabs.List className="inline-flex gap-1 rounded-2xl border border-border bg-surface p-1">
          {[
            { value: 'segments', label: 'Segmen' },
            { value: 'crew', label: 'Kru' },
            { value: 'outputs', label: 'Stage Monitor' },
          ].map((t) => (
            <Tabs.Trigger
              key={t.value}
              value={t.value}
              className="rounded-xl px-4 py-2 text-sm font-medium text-muted-foreground transition-colors data-[state=active]:bg-brand-gradient data-[state=active]:text-white"
            >
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="segments" className="mt-4">
          <div className="grid items-start gap-4 lg:grid-cols-[1fr_380px]">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Urutan segmen</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {segments.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                    Belum ada segmen. Tambahkan segmen pertama lewat form di samping, atau impor dari CSV.
                  </p>
                ) : (
                  segments.map((s, idx) => (
                    <div
                      key={s.id}
                      className={cn(
                        'flex items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors',
                        editingId === s.id ? 'border-primary/60 bg-primary/10' : 'border-border bg-background/40',
                      )}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface font-mono text-xs font-bold text-muted-foreground">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{s.title}</p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {formatDuration(s.durationSec)}
                          {s.category ? ` · ${s.category}` : ''}
                          {s.pic ? ` · PIC ${s.pic}` : ''}
                        </p>
                      </div>
                      {canEdit && (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busySegId === s.id || idx === 0} onClick={() => void moveSegment(s, -1)} aria-label={`Naikkan ${s.title}`}>
                            <ArrowUp />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busySegId === s.id || idx === segments.length - 1} onClick={() => void moveSegment(s, 1)} aria-label={`Turunkan ${s.title}`}>
                            <ArrowDown />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busySegId === s.id} onClick={() => void duplicateSegment(s)} aria-label={`Duplikat ${s.title}`}>
                            <Copy />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => startEdit(s)}>
                            Ubah
                          </Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" disabled={busySegId === s.id} onClick={() => setDeleteSeg(s)} aria-label={`Hapus ${s.title}`}>
                            <Trash2 />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            {canEdit ? (
              <Card className="lg:sticky lg:top-6">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base">{editingId ? 'Ubah segmen' : 'Tambah segmen'}</CardTitle>
                    {editingId && (
                      <Button variant="ghost" size="sm" onClick={resetForm}>
                        <X /> Batal
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <form onSubmit={submitSegment} className="space-y-3.5" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="seg-title">Judul segmen</Label>
                      <Input id="seg-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="mis. Opening & sambutan" maxLength={300} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="seg-min">Menit</Label>
                        <Input id="seg-min" type="number" min={0} max={1440} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} inputMode="numeric" />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="seg-sec">Detik</Label>
                        <Input id="seg-sec" type="number" min={0} max={59} value={form.seconds} onChange={(e) => setForm({ ...form, seconds: e.target.value })} inputMode="numeric" />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="seg-cat">Kategori</Label>
                        <Input id="seg-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="mis. MC" />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="seg-pic">PIC</Label>
                        <Input id="seg-pic" value={form.pic} onChange={(e) => setForm({ ...form, pic: e.target.value })} placeholder="Nama penanggung jawab" />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="seg-prompter">Teks prompter MC</Label>
                      <Textarea id="seg-prompter" rows={3} value={form.prompterText} onChange={(e) => setForm({ ...form, prompterText: e.target.value })} placeholder="Teks yang dibaca MC pada segmen ini…" />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="seg-notes">Catatan produksi</Label>
                      <Textarea id="seg-notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="seg-av">Catatan AV / lighting</Label>
                      <Textarea id="seg-av" rows={2} value={form.avNotes} onChange={(e) => setForm({ ...form, avNotes: e.target.value })} />
                    </div>
                    <FieldError message={segError} />
                    <Button type="submit" className="w-full" disabled={savingSeg}>
                      {savingSeg && <Spinner />} {editingId ? 'Simpan perubahan' : 'Tambah segmen'}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  Peran <b className="text-foreground">{detail.myRole}</b> hanya bisa melihat rundown. Hubungi owner untuk mengubah segmen.
                </CardContent>
              </Card>
            )}
          </div>
        </Tabs.Content>

        <Tabs.Content value="crew" className="mt-4">
          <div className="grid items-start gap-4 lg:grid-cols-[380px_1fr]">
            {canEdit ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Undang kru</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label>Peran undangan</Label>
                    <Select value={inviteRole} onValueChange={setInviteRole}>
                      <SelectTrigger aria-label="Peran kru">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manager">Manager — bisa edit &amp; jalanin show</SelectItem>
                        <SelectItem value="crew">Kru — ikut showtime &amp; prompter</SelectItem>
                        <SelectItem value="viewer">Viewer — hanya lihat</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="user-search">Cari pengguna</Label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="user-search"
                        value={userQuery}
                        onChange={(e) => setUserQuery(e.target.value)}
                        placeholder="Ketik username atau nama…"
                        className="pl-9"
                        autoComplete="off"
                      />
                    </div>
                    {searchingUsers && <p className="text-xs text-muted-foreground">Mencari pengguna…</p>}
                    {userQuery.trim().length >= 2 && !searchingUsers && userResults.length === 0 && (
                      <p className="text-xs text-muted-foreground">Tidak ada pengguna yang cocok (yang sudah jadi kru tidak ditampilkan).</p>
                    )}
                    <ul className="space-y-1.5">
                      {userResults.map((u) => (
                        <li key={u.id} className="flex items-center gap-3 rounded-xl border border-border bg-background/40 px-3 py-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-bold">
                            {u.name.slice(0, 2).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{u.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {u.username ? `@${u.username}` : 'tanpa username'}
                              {u.emailVerified ? ' · email terverifikasi' : ''}
                            </span>
                          </span>
                          <Button
                            size="sm"
                            disabled={invitingUserId !== null}
                            onClick={() => void inviteByUser(u)}
                          >
                            {invitingUserId === u.id ? <Spinner /> : <UserPlus />} Undang
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex items-center gap-3" aria-hidden>
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-xs text-muted-foreground">atau via email</span>
                    <span className="h-px flex-1 bg-border" />
                  </div>

                  <form onSubmit={invite} className="space-y-3.5" noValidate>
                    <div className="space-y-1.5">
                      <Label htmlFor="invite-email">Email kru</Label>
                      <Input id="invite-email" type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="kru@email.com" />
                    </div>
                    <Button type="submit" className="w-full" disabled={inviting || !inviteEmail.trim()}>
                      {inviting && <Spinner />} <UserPlus /> Kirim undangan via email
                    </Button>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Pengguna yang diundang menerima undangan langsung di dashboard-nya (notifikasi realtime)
                      dan bisa menerima atau menolaknya dari sana.
                    </p>
                  </form>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">Hanya manager/owner yang bisa mengelola kru.</CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Tim rundown ini</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex items-center gap-3 rounded-xl border border-border bg-background/40 px-3.5 py-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold text-white">O</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">Owner</span>
                    <span className="block truncate text-xs text-muted-foreground">ID #{detail.ownerId}</span>
                  </span>
                  <Badge>owner</Badge>
                </div>
                {detail.crew.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">Belum ada kru yang diundang.</p>
                ) : (
                  detail.crew.map((m) => (
                    <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background/40 px-3.5 py-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-xs font-bold">
                        {m.email.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{m.email}</span>
                        <span className="block text-xs text-muted-foreground">{m.status === 'pending' ? 'Menunggu diterima' : 'Sudah bergabung'}</span>
                      </span>
                      {canEdit ? (
                        <Select value={m.role} onValueChange={(v) => void changeRole(m, v)}>
                          <SelectTrigger className="h-9 w-36" aria-label={`Peran ${m.email}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="manager">Manager</SelectItem>
                            <SelectItem value="crew">Kru</SelectItem>
                            <SelectItem value="viewer">Viewer</SelectItem>
                          </SelectContent>
                        </Select>
                      ) : (
                        <Badge variant="secondary">{m.role}</Badge>
                      )}
                      {canEdit && (
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => setRemoveCrew(m)} aria-label={`Hapus ${m.email} dari kru`}>
                          <Trash2 />
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </Tabs.Content>

        <Tabs.Content value="outputs" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MonitorSmartphone className="h-4 w-4 text-primary" /> Link stage monitor
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Buka link ini di TV atau laptop panggung. Layar berganti otomatis mengikuti show — tanpa login. Token hanya tampil sekali saat dibuat.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <label className="sr-only" htmlFor="output-name">Nama monitor</label>
                  <Input id="output-name" value={outputName} onChange={(e) => setOutputName(e.target.value)} placeholder="Nama monitor (opsional) mis. LED Panggung" className="max-w-sm" />
                  <Button onClick={() => void createOutput()} disabled={creatingOutput}>
                    {creatingOutput && <Spinner />} <Link2 /> Buat link monitor
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Hanya manager/owner yang bisa membuat link monitor.</p>
              )}
              <div className="rounded-2xl border border-border bg-background/40 p-4" role="status">
                {livePres?.presentation ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="live" className="animate-pulse">LIVE</Badge>
                      <span className="text-sm font-medium">{livePres.presentation.title}</span>
                      <span className="text-xs text-muted-foreground">
                        slide {(livePres.presentation.currentSlideIndex ?? 0) + 1} dari {livePres.presentation.slideCount}
                        {livePres.presentation.sourceType ? ` · ${livePres.presentation.sourceType.toUpperCase()}` : ''}
                      </span>
                    </div>
                    {liveFrameUrl ? (
                      <img
                        src={liveFrameUrl}
                        alt="Slide presentasi yang sedang tayang"
                        className="mt-3 max-h-56 w-full rounded-xl border border-border bg-black object-contain"
                      />
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">Menunggu frame slide pertama dari aplikasi desktop…</p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Tidak ada presentasi yang sedang live. Operator dapat memutar PPT/PDF dari aplikasi desktop —
                    atur monitor di bawah untuk menampilkan presentasinya.
                  </p>
                )}
              </div>

              {outputs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">Belum ada link monitor.</p>
              ) : (
                <ul className="space-y-2">
                  {outputs.map((o) => (
                    <li key={o.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background/40 px-3.5 py-3">
                      <MonitorSmartphone className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{o.name ?? 'Stage monitor'}</span>
                        <span className="block text-xs text-muted-foreground">
                          Dibuat {o.createdAt ? new Date(o.createdAt).toLocaleString('id-ID') : '—'}
                          {o.lastUsedAt ? ` · terakhir dipakai ${new Date(o.lastUsedAt).toLocaleString('id-ID')}` : ''}
                        </span>
                        {!o.revokedAt && o.urlPath && (
                          <span className="mt-1.5 flex items-center gap-1.5">
                            <code className="min-w-0 flex-1 truncate rounded-md bg-black/30 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                              {monitorUrl(o.urlPath)}
                            </code>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 shrink-0"
                              aria-label="Salin URL stage monitor"
                              onClick={async () => {
                                const ok = await copyText(outputWebUrl(o));
                                if (ok) toast.success('URL stage monitor disalin');
                                else toast.error('Gagal menyalin URL.');
                              }}
                            >
                              <Copy />
                            </Button>
                            <Button asChild variant="ghost" size="icon" className="h-7 w-7 shrink-0">
                              <a href={monitorUrl(o.urlPath)} target="_blank" rel="noreferrer" aria-label="Buka stage monitor">
                                <ExternalLink />
                              </a>
                            </Button>
                          </span>
                        )}
                        {!o.revokedAt && !o.urlPath && (
                          <span className="mt-1 block text-[11px] text-warning">
                            Link lama tidak bisa ditampilkan lagi — buat link monitor baru.
                          </span>
                        )}
                      </span>
                      {o.revokedAt ? <Badge variant="destructive">Dicabut</Badge> : <Badge variant="success">Aktif</Badge>}
                      {canEdit && !o.revokedAt && (
                        <span className="flex flex-col items-start gap-2">
                          <span className="flex flex-wrap items-center gap-2">
                            <Select
                              value={o.displayMode ?? o.presentationMode ?? 'rundown'}
                              onValueChange={(v) =>
                                void updateOutputSettings(o, {
                                  mode: v as MonitorDisplayMode,
                                  pipPosition: o.pipPosition ?? 'bottom-right',
                                })
                              }
                            >
                              <SelectTrigger className="h-9 w-52" aria-label={`Mode tampilan ${o.name ?? 'monitor'}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="rundown">Live rundown saja</SelectItem>
                                <SelectItem value="presentation">Presentasi fullscreen</SelectItem>
                                <SelectItem value="pip">Presentasi PiP</SelectItem>
                                <SelectItem value="prompter">Prompter saja</SelectItem>
                                <SelectItem value="prod_notes">Catatan produksi saja</SelectItem>
                                <SelectItem value="tech_notes">Catatan teknis LED/Crew saja</SelectItem>
                              </SelectContent>
                            </Select>
                            {(o.displayMode ?? o.presentationMode ?? 'rundown') === 'pip' && (
                              <Select
                                value={o.pipPosition ?? 'bottom-right'}
                                onValueChange={(v) => void updateOutputSettings(o, { pipPosition: v as PipPosition })}
                              >
                                <SelectTrigger className="h-9 w-36" aria-label="Posisi PiP">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="bottom-right">Kanan bawah</SelectItem>
                                  <SelectItem value="bottom-left">Kiri bawah</SelectItem>
                                  <SelectItem value="top-right">Kanan atas</SelectItem>
                                  <SelectItem value="top-left">Kiri atas</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          </span>
                          {['rundown', 'presentation', 'pip'].includes(o.displayMode ?? o.presentationMode ?? 'rundown') && (
                            <span className="flex flex-col gap-1.5">
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-[#FF6A00]"
                                  checked={Boolean(o.overlayPrompter)}
                                  onChange={(e) => void updateOutputSettings(o, { overlayPrompter: e.target.checked })}
                                />
                                Overlay prompter
                              </label>
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-[#FF6A00]"
                                  checked={Boolean(o.overlayProdNotes)}
                                  onChange={(e) => void updateOutputSettings(o, { overlayProdNotes: e.target.checked })}
                                />
                                Overlay catatan produksi
                              </label>
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-[#FF6A00]"
                                  checked={Boolean(o.overlayTechNotes)}
                                  onChange={(e) => void updateOutputSettings(o, { overlayTechNotes: e.target.checked })}
                                />
                                Overlay catatan teknis
                              </label>
                            </span>
                          )}
                        </span>
                      )}
                      {canEdit && !o.revokedAt && (
                        <Button variant="outline" size="sm" onClick={() => setRevokeOutput(o)}>
                          Cabut
                        </Button>
                      )}
                      {canEdit && o.revokedAt && (
                        <Button variant="destructive" size="sm" onClick={() => setRemoveOutput(o)}>
                          <Trash2 />
                          Hapus
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </Tabs.Content>
      </Tabs.Root>

      {/* Import dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Impor segmen</DialogTitle>
            <DialogDescription>Impor dari file Excel atau tempel CSV. Segmen hasil impor ditambahkan di akhir rundown.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-xl border border-dashed border-border p-3.5">
            <p className="text-sm font-medium">Impor dari Excel (.xlsx)</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Kolom: Judul Segmen, Durasi, Kategori, PIC, Teks Prompter, Catatan Produksi, Catatan Teknis.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void downloadImportTemplate()}>
                <Download /> Unduh template Excel
              </Button>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90">
                <Upload className="h-4 w-4" />
                {importing ? 'Mengimpor…' : 'Pilih file Excel'}
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  disabled={importing}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void importExcelFile(f);
                  }}
                />
              </label>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="import-text">Atau tempel CSV (Judul, durasi, kategori, PIC)</Label>
            <Textarea
              id="import-text"
              rows={7}
              className="font-mono text-xs"
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={'Opening,600,MC,Andini\nKeynote,1200,Speaker,Budi\nAwarding,5:00,MC,Andini'}
            />
            <FieldError message={importError} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>Batal</Button>
            <Button onClick={() => void submitImport()} disabled={importing}>
              {importing && <Spinner />} <FileUp /> Impor segmen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Created output token (shown once) */}
      <Dialog open={createdOutput !== null} onOpenChange={(o) => !o && setCreatedOutput(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link stage monitor dibuat</DialogTitle>
            <DialogDescription>Simpan link ini sekarang — token hanya tampil sekali dan tidak bisa dilihat kembali.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input readOnly value={createdOutput ? outputWebUrl(createdOutput) : ''} aria-label="Link stage monitor" />
            <Button
              variant="secondary"
              onClick={async () => {
                if (!createdOutput) return;
                const ok = await copyText(outputWebUrl(createdOutput));
                if (ok) toast.success('Link disalin');
                else toast.error('Gagal menyalin link.');
              }}
            >
              <Copy /> Salin
            </Button>
          </div>
          <DialogFooter>
            <Button onClick={() => setCreatedOutput(null)}>Selesai</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Run problems */}
      <Dialog open={runProblems !== null} onOpenChange={(o) => !o && setRunProblems(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Belum bisa mulai show</DialogTitle>
            <DialogDescription>
              <ul className="list-disc space-y-1 pl-5">
                {(runProblems ?? []).map((p) => (
                  <li key={p}>{problemLabel(p)}</li>
                ))}
              </ul>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setRunProblems(null)}>Mengerti</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteSeg !== null}
        onOpenChange={(o) => !o && setDeleteSeg(null)}
        title={`Hapus segmen “${deleteSeg?.title ?? ''}”?`}
        description="Urutan segmen lain akan merapat. Tindakan ini tidak bisa dibatalkan."
        confirmLabel="Hapus segmen"
        destructive
        loading={busySegId !== null && busySegId === deleteSeg?.id}
        onConfirm={() => void confirmDeleteSegment()}
      />
      <ConfirmDialog
        open={removeCrew !== null}
        onOpenChange={(o) => !o && setRemoveCrew(null)}
        title={`Keluarkan ${removeCrew?.email ?? ''} dari kru?`}
        description="Kru langsung kehilangan akses ke rundown ini dan terputus dari sesi live yang sedang berjalan."
        confirmLabel="Keluarkan kru"
        destructive
        onConfirm={() => void confirmRemoveCrew()}
      />
      <ConfirmDialog
        open={revokeOutput !== null}
        onOpenChange={(o) => !o && setRevokeOutput(null)}
        title="Cabut link stage monitor ini?"
        description="Layar yang sedang memakai link ini langsung berhenti menerima update dengan kode OUTPUT_NOT_FOUND."
        confirmLabel="Cabut link"
        destructive
        onConfirm={() => void confirmRevokeOutput()}
      />
      <ConfirmDialog
        open={removeOutput !== null}
        onOpenChange={(o) => !o && setRemoveOutput(null)}
        title="Hapus stage monitor ini permanen?"
        description="Stage monitor yang sudah dicabut ini akan dihapus permanen dari daftar dan tidak bisa dikembalikan. Tindakan ini tidak memengaruhi monitor lain yang masih aktif."
        confirmLabel="Hapus permanen"
        destructive
        onConfirm={() => void confirmRemoveOutput()}
      />

      {!isOwner && (
        <p className="text-xs text-muted-foreground">
          Kamu masuk sebagai <b>{detail.myRole}</b>. Perubahan rundown diatur oleh owner/manager.
        </p>
      )}
    </div>
  );
}
