import { FolderX, Home } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Professional terminal state for pages opened on a rundown that no longer
 * exists (deleted by its owner, possibly while this screen was open).
 * Replaces skeleton hangs / misleading empty states / blank screens.
 */
export function RundownGoneState() {
  return (
    <Card className="border-dashed" role="alert">
      <CardContent className="flex flex-col items-center py-14 text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
          <FolderX className="h-7 w-7" />
        </span>
        <h1 className="mt-4 font-display text-xl font-bold">Rundown sudah dihapus</h1>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
          Rundown yang kamu buka tidak lagi tersedia — kemungkinan sudah dihapus oleh owner-nya. Rundown lain di
          akunmu tidak terpengaruh.
        </p>
        <Button asChild className="mt-6">
          <Link to="/app">
            <Home /> Kembali ke beranda
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
