import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last-resort guard: any render crash in a page used to unmount the whole
 * React tree, leaving the dark body background as a blank black screen
 * (frontend and desktop alike). Now users get a professional recovery
 * screen with a reload / back-home path instead.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Render error tertangkap ErrorBoundary:', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
        <Card className="w-full max-w-md border-warning/40 bg-surface/60">
          <CardContent className="flex flex-col items-center py-10 text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-warning/15 text-warning">
              <AlertTriangle className="h-7 w-7" />
            </span>
            <h1 className="mt-4 font-display text-xl font-bold">Terjadi masalah pada halaman ini</h1>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
              Tampilan berhenti merespons karena kesalahan tak terduga. Data show kamu aman — coba muat ulang
              halamannya, atau kembali ke beranda.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <Button onClick={() => window.location.reload()}>
                <RefreshCw /> Muat ulang halaman
              </Button>
              <Button variant="outline" onClick={() => { window.location.href = '/app'; }}>
                <Home /> Kembali ke beranda
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }
}
