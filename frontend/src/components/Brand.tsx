import { cn } from '@/lib/utils';

/** Official logo artwork (brand lockup with wordmark, from logo-jshowmanagement/2.png). */
export function BrandMark({ className }: { className?: string }) {
  return (
    <img
      src="/logo.png"
      alt="JSHOWMANAGEMENT"
      className={cn('h-9 w-9 rounded-[22%] object-contain', className)}
      draggable={false}
    />
  );
}

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <img
        src="/logo.png"
        alt=""
        className={cn('rounded-[22%] object-contain', compact ? 'h-9 w-9' : 'h-10 w-10')}
        draggable={false}
      />
      {compact ? (
        <span className="sr-only">JSHOWMANAGEMENT</span>
      ) : (
        <span className="font-display text-base font-bold tracking-tight text-foreground">
          JSHOW<span className="text-brand-gradient">MANAGEMENT</span>
        </span>
      )}
    </span>
  );
}
