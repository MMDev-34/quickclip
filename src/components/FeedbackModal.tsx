import { useEffect, useState, type FormEvent } from 'react';
import { Check, MessageSquare, Star, X } from 'lucide-react';
import { submitUserFeedback } from '../api';
import { mirrorFeedbackToFirestore } from '../services/firestoreAdmin';
import type { FeedbackCategory, StudentRecord } from '../types';

interface FeedbackModalProps {
  open: boolean;
  student: StudentRecord | null;
  currentPath: string;
  onClose: () => void;
}

const CATEGORIES: ReadonlyArray<{ id: FeedbackCategory; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'bug', label: 'Bug report' },
  { id: 'feature', label: 'Feature idea' },
  { id: 'ux', label: 'UI / UX' },
];

export function FeedbackModal({
  open,
  student,
  currentPath,
  onClose,
}: FeedbackModalProps) {
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [category, setCategory] = useState<FeedbackCategory>('general');
  const [rating, setRating] = useState(5);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSenderName(student?.fullName || '');
    setSenderEmail(student?.email || '');
    setCategory('general');
    setRating(5);
    setMessage('');
    setError(null);
    setSubmitted(false);
  }, [open, student]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedMessage = message.trim();
    if (trimmedMessage.length < 3) {
      setError('Please write at least a short message (3+ characters).');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await submitUserFeedback({
        zprn: student?.zprn,
        senderName: senderName.trim() || student?.fullName || 'Visitor',
        senderEmail: senderEmail.trim(),
        category,
        message: trimmedMessage,
        rating,
        page: currentPath || '/',
      });

      await mirrorFeedbackToFirestore({
        id: result.feedback.id,
        zprn: student?.zprn,
        senderName: result.feedback.senderName,
        senderEmail: result.feedback.senderEmail,
        category,
        message: trimmedMessage,
        rating,
        page: currentPath || '/',
      });

      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send feedback.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="qc-enter w-full max-w-lg rounded-2xl border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--qc-border)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-4 w-4 text-[var(--qc-accent)]" strokeWidth={1.75} aria-hidden="true" />
            <h2
              id="feedback-modal-title"
              className="font-display text-base font-medium tracking-[-0.01em] text-[var(--qc-fg)]"
            >
              Send feedback
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close feedback dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {submitted ? (
          <div className="px-6 py-8 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[var(--qc-positive)]/12 text-[var(--qc-positive)]">
              <Check className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </div>
            <h3 className="mt-4 font-display text-lg font-medium text-[var(--qc-fg)]">
              Feedback received
            </h3>
            <p className="mt-1.5 text-sm text-[var(--qc-fg-secondary)]">
              Thank you for helping improve QuickClip. Your note has been forwarded to the admin panel.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-6 inline-flex h-9 items-center justify-center rounded-[8px] bg-[var(--qc-fg)] px-5 text-xs font-medium text-[var(--qc-bg)] hover:opacity-90 transition-opacity cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
            <div>
              <span className="block text-[13px] font-medium text-[var(--qc-fg)]">
                Topic
              </span>
              <div
                role="radiogroup"
                aria-label="Feedback topic"
                className="mt-1.5 grid grid-cols-2 gap-1 rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-1 sm:grid-cols-4"
              >
                {CATEGORIES.map((cat) => {
                  const active = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setCategory(cat.id)}
                      className={`h-8 rounded-[6px] px-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                          : 'text-[var(--qc-fg-secondary)] hover:text-[var(--qc-fg)]'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="block text-[13px] font-medium text-[var(--qc-fg)]">
                Experience rating
              </span>
              <div className="mt-1.5 flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = star <= rating;
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      aria-label={`Rate ${star} out of 5`}
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-[8px] border transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--qc-accent)]/40 bg-[var(--qc-accent-subtle)] text-[var(--qc-accent)]'
                          : 'border-[var(--qc-border)] bg-[var(--qc-bg)] text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                      }`}
                    >
                      <Star
                        className="h-4 w-4"
                        strokeWidth={1.6}
                        fill={active ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
                <span className="ml-2 font-mono text-xs text-[var(--qc-fg-muted)] tabular-nums">
                  {rating}/5
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="feedback-name"
                  className="block text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  Your name
                </label>
                <input
                  id="feedback-name"
                  type="text"
                  maxLength={80}
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder="Optional (defaults to Visitor)"
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="feedback-email"
                  className="block text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  Email
                </label>
                <input
                  id="feedback-email"
                  type="email"
                  maxLength={120}
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                  placeholder="Optional for follow-up"
                  className="mt-1.5 h-9 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
                />
              </div>
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="feedback-message"
                  className="text-[13px] font-medium text-[var(--qc-fg)]"
                >
                  Your feedback
                </label>
                <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                  {message.length}/2000
                </span>
              </div>
              <textarea
                id="feedback-message"
                required
                rows={4}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Share a bug, suggestion, or what worked well..."
                className="mt-1.5 w-full resize-none rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 py-2.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-[var(--qc-border)] pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="h-9 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-4 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || message.trim().length < 3}
                className="qc-btn-accent h-9 rounded-[8px] bg-[var(--qc-accent)] px-5 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {submitting ? 'Sending...' : 'Send feedback'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
