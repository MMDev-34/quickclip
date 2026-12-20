import * as React from 'react';
import { cn } from '@/src/lib/utils';
import { Label } from '@/src/components/ui/label';

function FieldSet({ className, ...props }: React.ComponentProps<'fieldset'>) {
  return (
    <fieldset
      data-slot="field-set"
      className={cn('flex flex-col gap-4 border-0 p-0 m-0 min-w-0', className)}
      {...props}
    />
  );
}

function FieldLegend({
  className,
  variant = 'legend',
  ...props
}: React.ComponentProps<'legend'> & { variant?: 'legend' | 'label' }) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={cn(
        'font-medium text-foreground',
        variant === 'legend' ? 'text-sm' : 'text-xs',
        className
      )}
      {...props}
    />
  );
}

function FieldGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-group"
      className={cn('flex w-full flex-col gap-4', className)}
      {...props}
    />
  );
}

function Field({
  className,
  orientation = 'vertical',
  ...props
}: React.ComponentProps<'div'> & { orientation?: 'vertical' | 'horizontal' }) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      className={cn(
        'group/field flex w-full min-w-0 gap-1.5 data-[invalid]:text-destructive data-[disabled]:opacity-60',
        orientation === 'horizontal'
          ? 'flex-row items-center justify-between gap-4'
          : 'flex-col',
        className
      )}
      {...props}
    />
  );
}

function FieldLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return (
    <Label
      data-slot="field-label"
      className={cn('group-data-[invalid]/field:text-destructive', className)}
      {...props}
    />
  );
}

function FieldTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-title"
      className={cn('text-xs font-medium text-foreground', className)}
      {...props}
    />
  );
}

function FieldDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="field-description"
      className={cn(
        'text-[11px] leading-normal text-muted-foreground group-data-[invalid]/field:text-destructive',
        className
      )}
      {...props}
    />
  );
}

export { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle };
