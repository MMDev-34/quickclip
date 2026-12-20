import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, MailCheck, ShieldCheck } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/src/components/ui/alert';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/src/components/ui/card';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/src/components/ui/field';
import { Input } from '@/src/components/ui/input';
import { Spinner } from '@/src/components/ui/spinner';
import { adminChangePassword, adminSendEmailOtp, adminVerifyEmailOtp } from '../../api';
import {
  isFirebaseGoogleAdmin,
  setActiveAdminGoogleEmail,
  updateFirestoreAdminEmail,
} from '../../services/firestoreAdmin';
import type { AdminSettingsData } from '../../types';
import { formatDateTime } from './adminFormatters';

interface AdminSettingsTabProps {
  adminToken: string;
  settings: AdminSettingsData | null;
  googleAdminConnected: boolean;
  onSettingsUpdated: (next: AdminSettingsData) => void;
  onGoogleAdminStatusChanged: (connected: boolean) => void;
  onBanner: (kind: 'ok' | 'err', text: string) => void;
}

export function AdminSettingsTab({
  adminToken,
  settings,
  googleAdminConnected,
  onSettingsUpdated,
  onGoogleAdminStatusChanged,
  onBanner,
}: AdminSettingsTabProps) {
  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);

  // Admin email OTP state
  const [newEmail, setNewEmail] = useState('');
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpValue, setOtpValue] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [firestoreSyncBusy, setFirestoreSyncBusy] = useState(false);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    if (newPassword.trim().length < 8) {
      onBanner('err', 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      onBanner('err', 'New password and confirmation do not match.');
      return;
    }

    setPasswordBusy(true);
    try {
      const res = await adminChangePassword(adminToken, {
        currentPassword,
        newPassword: newPassword.trim(),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (settings) {
        onSettingsUpdated({
          ...settings,
          authMode: 'claimed',
          passwordUpdatedAt: res.passwordUpdatedAt,
        });
      }
      onBanner('ok', 'Admin password updated successfully.');
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Failed to update admin password.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    const cleaned = newEmail.trim().toLowerCase();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
      onBanner('err', 'Enter a valid Google email address.');
      return;
    }
    setEmailBusy(true);
    try {
      const res = await adminSendEmailOtp(adminToken, cleaned);
      setOtpSentTo(res.maskedEmail);
      setOtpValue('');
      onBanner('ok', `Verification code sent to ${res.maskedEmail}.`);
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Could not send verification OTP.');
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    const cleanedEmail = newEmail.trim().toLowerCase();
    const cleanedOtp = otpValue.replace(/\D/g, '');
    if (cleanedOtp.length !== 6) {
      onBanner('err', 'Enter the 6-digit OTP code from your inbox.');
      return;
    }

    setEmailBusy(true);
    try {
      const res = await adminVerifyEmailOtp(adminToken, {
        newEmail: cleanedEmail,
        otp: cleanedOtp,
      });

      let syncedFirestore = false;
      if (googleAdminConnected && isFirebaseGoogleAdmin()) {
        try {
          await updateFirestoreAdminEmail(res.adminEmail);
          syncedFirestore = true;
          onGoogleAdminStatusChanged(isFirebaseGoogleAdmin(res.adminEmail));
        } catch (syncErr) {
          console.warn('Firestore adminConfig sync skipped:', syncErr);
        }
      }

      setActiveAdminGoogleEmail(res.adminEmail);
      setOtpSentTo(null);
      setOtpValue('');
      setNewEmail('');
      if (settings) {
        onSettingsUpdated({
          ...settings,
          adminEmail: res.adminEmail,
          emailUpdatedAt: res.emailUpdatedAt,
        });
      }

      onBanner(
        'ok',
        syncedFirestore
          ? `Admin email updated to ${res.adminEmail} and synced to Firestore. Sign in with the new Google account to continue managing Firestore.`
          : `Admin email verified and updated to ${res.adminEmail}. Sign in with your previous Google admin email once and click "Sync to Firestore" to update database rules permission.`
      );
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleManualFirestoreSync() {
    if (!settings?.adminEmail) return;
    setFirestoreSyncBusy(true);
    try {
      await updateFirestoreAdminEmail(settings.adminEmail);
      onGoogleAdminStatusChanged(isFirebaseGoogleAdmin(settings.adminEmail));
      onBanner('ok', `Synced ${settings.adminEmail} to Firestore adminConfig/security.`);
    } catch (err) {
      onBanner(
        'err',
        err instanceof Error
          ? err.message
          : 'Could not sync to Firestore. Ensure you are signed in with the current Google admin email and updated firestore.rules.'
      );
    } finally {
      setFirestoreSyncBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* Admin Email Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <MailCheck className="size-4 text-primary" aria-hidden="true" />
              <span>Admin Google email</span>
            </CardTitle>
            <Badge variant={googleAdminConnected ? 'positive' : 'secondary'}>
              {googleAdminConnected ? 'Connected' : 'Not signed in'}
            </Badge>
          </div>
          <CardDescription>
            Update the verified Google account authorized for Firestore moderation and Excel uploads by confirming a 6-digit OTP sent to the new email.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[11px] text-muted-foreground">Current admin email</span>
              <span className="truncate font-mono font-medium text-foreground">
                {settings?.adminEmail || 'Loading…'}
              </span>
            </div>
            {settings?.emailUpdatedAt && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                {formatDateTime(settings.emailUpdatedAt)}
              </span>
            )}
          </div>

          {settings && !settings.resendConfigured && (
            <Alert>
              <AlertTitle>Email OTP service needed</AlertTitle>
              <AlertDescription className="text-xs">
                Set <span className="font-mono">RESEND_API_KEY</span> (and a verified <span className="font-mono">RESEND_FROM_EMAIL</span>) on your server to send email OTP codes.
              </AlertDescription>
            </Alert>
          )}

          {!otpSentTo ? (
            <form onSubmit={handleSendOtp} className="flex flex-col gap-4">
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="admin-new-email">New admin email</FieldLabel>
                  <Input
                    id="admin-new-email"
                    type="email"
                    placeholder="new-admin@gmail.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                  />
                  <FieldDescription>
                    A 6-digit verification code will be sent to this address before saving.
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={emailBusy || !newEmail.trim()}>
                  {emailBusy && <Spinner aria-hidden="true" />}
                  <span>Send OTP</span>
                </Button>
                {googleAdminConnected && settings?.adminEmail && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleManualFirestoreSync}
                    disabled={firestoreSyncBusy}
                  >
                    {firestoreSyncBusy && <Spinner aria-hidden="true" />}
                    <span>Sync to Firestore</span>
                  </Button>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
              <Alert>
                <ShieldCheck className="size-4" aria-hidden="true" />
                <AlertTitle>OTP sent to {otpSentTo}</AlertTitle>
                <AlertDescription className="text-xs">
                  Enter the 6-digit code from your inbox (valid for 10 minutes).
                </AlertDescription>
              </Alert>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="admin-email-otp">6-digit verification code</FieldLabel>
                  <Input
                    id="admin-email-otp"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={otpValue}
                    onChange={(e) => setOtpValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="font-mono tracking-[0.35em]"
                    required
                  />
                </Field>
              </FieldGroup>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={emailBusy || otpValue.length !== 6}>
                  {emailBusy && <Spinner aria-hidden="true" />}
                  <span>Verify &amp; update email</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setOtpSentTo(null);
                    setOtpValue('');
                  }}
                  disabled={emailBusy}
                >
                  Change email
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Admin Password Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-primary" aria-hidden="true" />
              <span>Admin console password</span>
            </CardTitle>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => setShowPasswords((v) => !v)}
            >
              {showPasswords ? (
                <EyeOff data-icon="inline-start" aria-hidden="true" />
              ) : (
                <Eye data-icon="inline-start" aria-hidden="true" />
              )}
              <span>{showPasswords ? 'Hide' : 'Show'}</span>
            </Button>
          </div>
          <CardDescription>
            Change the passcode used to unlock the <span className="font-mono">/qu-admin</span> console. Stored salted and hashed on the server.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {settings?.passwordUpdatedAt && (
            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
              <span className="text-[11px] text-muted-foreground">Last updated</span>
              <span className="font-mono text-[11px] text-foreground tabular-nums">
                {formatDateTime(settings.passwordUpdatedAt)}
              </span>
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} className="flex flex-col gap-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="admin-cur-pwd">Current password</FieldLabel>
                <Input
                  id="admin-cur-pwd"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="admin-new-pwd">New password</FieldLabel>
                <Input
                  id="admin-new-pwd"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
                <FieldDescription>At least 8 characters.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="admin-confirm-pwd">Confirm new password</FieldLabel>
                <Input
                  id="admin-confirm-pwd"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </Field>
            </FieldGroup>
            <div>
              <Button type="submit" disabled={passwordBusy || !currentPassword || !newPassword}>
                {passwordBusy && <Spinner aria-hidden="true" />}
                <span>Update password</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
