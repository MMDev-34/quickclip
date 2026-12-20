import type { FormEvent } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, Lock, Shield } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/src/components/ui/alert';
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
  emailInput: string;
  passwordInput: string;
  showPassword: boolean;
  authBusy: boolean;
  authError: string | null;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onToggleShowPassword: () => void;
  onSubmit: (e: FormEvent) => void;
  onBackHome: () => void;
}

export function AdminAuthGate({
  authMode,
  emailInput,
  passwordInput,
  showPassword,
  authBusy,
  authError,
  onEmailChange,
  onPasswordChange,
  onToggleShowPassword,
  onSubmit,
  onBackHome,
}: AdminAuthGateProps) {
  const isUnconfigured = authMode === 'unclaimed';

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
            {isUnconfigured ? 'Admin login unavailable' : 'Admin sign in'}
          </CardTitle>
          <CardDescription>
            {isUnconfigured
              ? 'No admin passcode is configured on the server yet. Passcode setup from the website is disabled.'
              : 'Enter the configured admin email and passcode to unlock QuickClip administration.'}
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
        ) : isUnconfigured ? (
          <CardContent>
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>Server configuration required</AlertTitle>
              <AlertDescription>
                Set <code className="font-mono text-xs">ADMIN_PASSCODE</code> (and optionally{' '}
                <code className="font-mono text-xs">ADMIN_GOOGLE_EMAIL</code>) in your server
                environment secrets, then restart the app to sign in.
              </AlertDescription>
            </Alert>
          </CardContent>
        ) : (
          <form onSubmit={onSubmit}>
            <CardContent className="flex flex-col gap-4">
              <FieldGroup>
                <Field data-invalid={authError ? true : undefined}>
                  <FieldLabel htmlFor="admin-email-input">Admin email</FieldLabel>
                  <Input
                    id="admin-email-input"
                    type="email"
                    autoComplete="username"
                    required
                    maxLength={120}
                    value={emailInput}
                    onChange={(e) => onEmailChange(e.target.value)}
                    placeholder="admin@example.com"
                    autoFocus
                    aria-invalid={authError ? true : undefined}
                  />
                </Field>

                <Field data-invalid={authError ? true : undefined}>
                  <FieldLabel htmlFor="admin-passcode-input">Admin passcode</FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="admin-passcode-input"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      maxLength={128}
                      value={passwordInput}
                      onChange={(e) => onPasswordChange(e.target.value)}
                      placeholder="Enter admin passcode"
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
                  <FieldDescription>
                    Both the admin email and passcode must match the server configuration.
                  </FieldDescription>
                </Field>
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
                    Unlock admin console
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
