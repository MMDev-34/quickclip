import * as React from 'react';
import { cn } from '@/src/lib/utils';

interface AvatarContextValue {
  imageStatus: 'loading' | 'loaded' | 'error';
  setImageStatus: (status: 'loading' | 'loaded' | 'error') => void;
}

const AvatarContext = React.createContext<AvatarContextValue | null>(null);

function Avatar({ className, ...props }: React.ComponentProps<'span'>) {
  const [imageStatus, setImageStatus] = React.useState<'loading' | 'loaded' | 'error'>('loading');

  return (
    <AvatarContext.Provider value={{ imageStatus, setImageStatus }}>
      <span
        data-slot="avatar"
        className={cn(
          'relative flex size-8 shrink-0 overflow-hidden rounded-full border border-border bg-muted select-none',
          className
        )}
        {...props}
      />
    </AvatarContext.Provider>
  );
}

function AvatarImage({
  className,
  src,
  alt = '',
  onLoad,
  onError,
  ...props
}: React.ComponentProps<'img'>) {
  const ctx = React.useContext(AvatarContext);
  const prevSrcRef = React.useRef(src);

  React.useEffect(() => {
    if (prevSrcRef.current !== src) {
      prevSrcRef.current = src;
      ctx?.setImageStatus('loading');
    }
  }, [src, ctx]);

  if (!src || ctx?.imageStatus === 'error') {
    return null;
  }

  return (
    <img
      data-slot="avatar-image"
      src={src}
      alt={alt}
      decoding="async"
      draggable={false}
      onLoad={(e) => {
        ctx?.setImageStatus('loaded');
        onLoad?.(e);
      }}
      onError={(e) => {
        ctx?.setImageStatus('error');
        onError?.(e);
      }}
      className={cn('aspect-square size-full object-cover object-center', className)}
      {...props}
    />
  );
}

function AvatarFallback({ className, ...props }: React.ComponentProps<'span'>) {
  const ctx = React.useContext(AvatarContext);

  if (ctx?.imageStatus === 'loaded') {
    return null;
  }

  return (
    <span
      data-slot="avatar-fallback"
      className={cn(
        'flex size-full items-center justify-center rounded-full bg-secondary font-display text-[11px] font-semibold text-secondary-foreground uppercase tracking-wide',
        className
      )}
      {...props}
    />
  );
}

export { Avatar, AvatarImage, AvatarFallback };
