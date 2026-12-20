import type { FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Lock, Shield } from 'lucide-react';
import { Alert, AlertDescription } from '@/src/components/ui/alert';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/src/components/ui/field';
import { Input } from '@/src/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/src/components/ui/input-group';
import { Skeleton } from '@/src/components/ui/skeleton';
import { Spinner } from '@/src/components/ui/spinner';

interface AdminAuthGateProps {
  authMode: 'loading' | 'unclaimed' | 'claimed' | 'env';
  passwordInput: string;
  confirmPasswordInput: string;
  showPassword: boolean;
  authBusy: boolean;
  authError: string | null;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onToggleShowPassword: () => void;
  onSubmit: (e: FormEvent) => void;
  onBackHome: () => void;
}

export function AdminAuthGate({
  authMode,
  passwordInput,
  confirmPasswordInput,
  showPassword,
  authBusy,
  authError,
  onPasswordChange,
  onConfirmPasswordChange,
  onToggleShowPassword,
  onSubmit,
  onBackHome,
}: AdminAuthGateProps) {
  const isUnclaimed = authMode === 'unclaimed';

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 py-14 sm:px-6 lg:py-20">
      <div>
        <Button variant="ghost" size="sm" onClick={onBackHome} className="text-muted-foreground">
          <ArrowLeft data-icon="inline-start" aria-hidden="true" />
          Back to QuickClip
        </Button>
      </div>

      <Card className="qc-enter">
        <CardHeader>
          <div className="mb-1 flex size-9 items-center justify-center rounded-lg border border-border bg-muted text-primary">
            <Shield className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <CardTitle className="text-lg font-semibold">
            {isUnclaimed ? 'Claim admin access' : 'Admin sign in'}
          </CardTitle>
          <CardDescription>
            {isUnclaimed
              ? 'No ADMIN_PASSCODE is configured yet. Create an initial passcode (stored hashed on the server) to unlock QuickClip administration.'
              : 'Enter the QuickClip admin passcode to manage student accounts, bans, traffic analytics, and user feedback.'}
          </CardDescription>
        </CardHeader>

        {authMode === 'loading' ? (
          <CardContent>
            <div className="flex flex-col gap-3">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          </CardContent>
        ) : (
          <form onSubmit={onSubmit}>
            <CardContent className="flex flex-col gap-4">
              <FieldGroup>
                <Field data-invalid={authError ? true : undefined}>
                  <FieldLabel htmlFor="admin-passcode-input">
                    {isUnclaimed ? 'New admin passcode' : 'Admin passcode'}
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="admin-passcode-input"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={isUnclaimed ? 8 : 1}
                      maxLength={128}
                      value={passwordInput}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder={isUnclaimed ? 'At least 8 characters' : 'Enter admin passcode'}
                      autoFocus
                      aria-invalid={authError ? true : undefined}
                    />
                    <InputGroupAddon align="inline-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={onToggleShowPassword}
                        aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
                      >
                        {showPassword ? (
                          <EyeOff aria-hidden="true" />
                        ) : (
                          <Eye aria-hidden="true" />
                        )}
                      </Button>
                    </InputGroupAddon>
                  </InputGroup>
                  {isUnclaimed && (
                    <FieldDescription>
                      Use at least 8 characters. Passcodes are never stored in plain text.
                    </FieldDescription>
                  )}
                </Field>

                {isUnclaimed && (
                  <Field>
                    <FieldLabel htmlFor="admin-passcode-confirm">Confirm passcode</FieldLabel>
                    <Input
                      id="admin-passcode-confirm"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      maxLength={128}
                      value={confirmPasswordInput}
                      onChange={(e) => onConfirmPasswordChange(e.target.value)}
                      placeholder="Re-enter passcode"
                    />
                  </Field>
                )}
              </FieldGroup>

              {authError && (
                <Alert variant="destructive">
                  <AlertCircle aria-hidden="true" />
                  <AlertDescription>{authError}</AlertDescription>
                </Alert>
              )}
            </CardContent>

            <CardFooter>
              <Button type="submit" disabled={authBusy} size="lg" className="w-full">
                {authBusy ? (
                  <>
                    <Spinner data-icon="inline-start" />
                    Verifying...
                  </>
                ) : (
                  <>
                    <Lock data-icon="inline-start" aria-hidden="true" />
                    {isUnclaimed ? 'Set passcode & open admin' : 'Unlock admin console'}
                  </>
                )}
              </Button>
            </CardFooter>
          </form>
        )}
      </Card>
    </main>
  );
}
