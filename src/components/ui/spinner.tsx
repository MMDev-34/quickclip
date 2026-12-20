import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/src/lib/utils';

function Spinner({ className, ...props }: React.ComponentProps<typeof Loader2>) {
  return (
    <Loader2
      role="status"
      aria-label="Loading"
      data-slot="spinner"
      className={cn('size-3.5 animate-spin', className)}
      {...props}
    />
  );
}

export { Spinner };
