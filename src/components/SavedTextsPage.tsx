import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Maximize2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatRoomCode } from '../api';
import {
  createPersonalSavedTextFirestore,
  deleteUserSavedTextFirestore,
} from '../services/firestoreRooms';
import type { UserSavedText } from '../types';

const MAX_BYTES = 20480;

type SavedFilter = 'all' | 'rooms' | 'personal' | 'code' | 'links';
type SavedSort = 'newest' | 'oldest' | 'largest';

interface SavedTextsPageProps {
  uid: string;
  items: UserSavedText[];
  loading: boolean;
  loadError: string | null;
  startWithComposerOpen?: boolean;
  uploadTarget?: { code: string; name: string } | null;
  onCancelUpload?: () => void;
  onSelectForBoard?: (item: UserSavedText) => Promise<void>;
  onBackHome: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatSavedDate(ts: number): string {
  return new Date(ts).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
}

function formatSavedDateTime(ts: number): string {
  return new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function detectSnippetKind(content: string): 'link' | 'code' | 'text' {
  const trimmed = content.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) return 'link';
  if (
    /[{};]|=>|\bfunction\b|\bconst\b|\bimport\b|\bdef\b|\bclass\b|\bSELECT\b|\b#include\b|<\/?[a-z][\s\S]*>/i.test(
      trimmed
    )
  ) {
    return 'code';
  }
  return 'text';
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || 'quickclip-note';
}

export function SavedTextsPage({
  uid,
  items,
  loading,
  loadError,
  startWithComposerOpen = false,
  uploadTarget = null,
  onCancelUpload,
  onSelectForBoard,
  onBackHome,
}: SavedTextsPageProps) {
  const [composerOpen, setComposerOpen] = useState(startWithComposerOpen);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<SavedFilter>('all');
  const [sortBy, setSortBy] = useState<SavedSort>('newest');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [viewingItem, setViewingItem] = useState<UserSavedText | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!viewingItem) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setViewingItem(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewingItem]);

  const noteBytes = useMemo(
    () => new TextEncoder().encode(noteContent).length,
    [noteContent]
  );

  const totalBytes = useMemo(
    () => items.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [items]
  );

  const counts = useMemo(() => {
    let rooms = 0;
    let personal = 0;
    let code = 0;
    let links = 0;
    for (const item of items) {
      if (item.roomCode) rooms += 1;
      else personal += 1;
      const kind = detectSnippetKind(item.content);
      if (kind === 'code') code += 1;
      if (kind === 'link') links += 1;
    }
    return { all: items.length, rooms, personal, code, links };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (filter === 'rooms' && !item.roomCode) return false;
      if (filter === 'personal' && item.roomCode) return false;
      if (filter === 'code' && detectSnippetKind(item.content) !== 'code') return false;
      if (filter === 'links' && detectSnippetKind(item.content) !== 'link') return false;
      if (!q) return true;
      return (
        item.content.toLowerCase().includes(q) ||
        item.roomName.toLowerCase().includes(q) ||
        item.roomCode.toLowerCase().includes(q) ||
        formatRoomCode(item.roomCode).toLowerCase().includes(q)
      );
    });

    if (sortBy === 'oldest') {
      return [...list].sort((a, b) => a.createdAt - b.createdAt);
    }
    if (sortBy === 'largest') {
      return [...list].sort((a, b) => b.sizeBytes - a.sizeBytes);
    }
    return [...list].sort((a, b) => b.createdAt - a.createdAt);
  }, [items, filter, search, sortBy]);

  async function handleCreateNote(e: FormEvent) {
    e.preventDefault();
    if (!noteContent.trim()) {
      setComposerError('Write or paste some text to save.');
      return;
    }
    if (noteBytes > MAX_BYTES) {
      setComposerError(`Note exceeds the ${formatBytes(MAX_BYTES)} limit.`);
      return;
    }
    setSavingNote(true);
    setComposerError(null);
    try {
      await createPersonalSavedTextFirestore(uid, noteTitle, noteContent);
      setNoteTitle('');
      setNoteContent('');
      setComposerOpen(false);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Could not save note.');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleCopy(item: UserSavedText) {
    try {
      await navigator.clipboard.writeText(item.content);
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === item.id ? null : current));
      }, 1800);
    } catch {
      setActionError('Clipboard copy failed.');
    }
  }

  function handleDownload(item: UserSavedText) {
    try {
      const blob = new Blob([item.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeFilename(item.roomName || item.roomCode)}.txt`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setActionError('Could not download file.');
    }
  }

  async function handleConfirmDelete(itemId: string) {
    setDeletingId(itemId);
    setActionError(null);
    try {
      await deleteUserSavedTextFirestore(uid, itemId);
      setConfirmDeleteId(null);
      if (viewingItem?.id === itemId) {
        setViewingItem(null);
      }
    } catch {
      setActionError('Could not delete saved text.');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleUploadItem(item: UserSavedText) {
    if (!onSelectForBoard || uploadingId) return;
    if (item.sizeBytes > MAX_BYTES) {
      setActionError(`Selected text exceeds the ${formatBytes(MAX_BYTES)} limit.`);
      return;
    }
    setUploadingId(item.id);
    setActionError(null);
    try {
      await onSelectForBoard(item);
      setViewingItem(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not upload saved text to board.'
      );
    } finally {
      setUploadingId(null);
    }
  }

  return (
    <main className="mx-auto max-w-[1160px] px-4 py-7 sm:px-6 lg:py-9">
      {/* Page Header */}
      <section className="qc-enter flex flex-col gap-4 border-b border-[var(--qc-border)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <button
            type="button"
            onClick={uploadTarget && onCancelUpload ? onCancelUpload : onBackHome}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            <span>
              {uploadTarget ? `Back to ${uploadTarget.name}` : 'Back to home'}
            </span>
          </button>
          <h1 className="mt-2 font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-medium leading-[1.15] tracking-[-0.025em] text-[var(--qc-fg)]">
            {uploadTarget ? 'Select saved text' : 'Saved texts'}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--qc-fg-muted)]">
            {uploadTarget ? (
              <>
                <span>
                  Uploading to{' '}
                  <span className="font-medium text-[var(--qc-fg)]">
                    {uploadTarget.name}
                  </span>
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
                  {formatRoomCode(uploadTarget.code)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">20 KB max</span>
              </>
            ) : (
              <>
                <span className="font-mono tabular-nums">
                  {loading
                    ? 'Loading...'
                    : `${items.length} ${items.length === 1 ? 'block' : 'blocks'}`}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(totalBytes)} total</span>
                <span aria-hidden="true">·</span>
                <span>Kept permanently even after rooms expire</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setComposerOpen((v) => !v);
            setComposerError(null);
          }}
          className={`inline-flex h-10 items-center justify-center gap-2 rounded-[8px] px-4 text-sm font-medium active:scale-[0.98] transition-[color,background-color,border-color,opacity,transform] duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
            composerOpen
              ? 'border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] text-[var(--qc-fg)] hover:bg-[var(--qc-raised)]'
              : 'qc-btn-accent bg-[var(--qc-accent)] text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)]'
          }`}
        >
          {composerOpen ? (
            <>
              <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span>Close composer</span>
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span>New note</span>
            </>
          )}
        </button>
      </section>

      {/* Inline Quick Note Composer */}
      {composerOpen && (
        <section className="qc-enter mt-6 qc-card rounded-2xl p-5 sm:p-6">
          <form onSubmit={handleCreateNote} className="space-y-4">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="font-display text-base font-medium text-[var(--qc-fg)]">
                Add personal note
              </h2>
              <span
                className={`font-mono text-xs tabular-nums ${
                  noteBytes > MAX_BYTES ? 'text-[var(--qc-danger)]' : 'text-[var(--qc-fg-muted)]'
                }`}
              >
                {formatBytes(noteBytes)} / {formatBytes(MAX_BYTES)}
              </span>
            </div>

            <div>
              <label
                htmlFor="saved-note-title"
                className="block text-[13px] font-medium text-[var(--qc-fg)]"
              >
                Label
              </label>
              <input
                id="saved-note-title"
                type="text"
                maxLength={60}
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="OS lab commands, SQL queries, project links"
                className="mt-1.5 h-10 w-full rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] px-3.5 text-sm text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
              />
            </div>

            <div>
              <label
                htmlFor="saved-note-content"
                className="block text-[13px] font-medium text-[var(--qc-fg)]"
              >
                Text or code
              </label>
              <textarea
                id="saved-note-content"
                rows={6}
                value={noteContent}
                onChange={(e) => {
                  setNoteContent(e.target.value);
                  if (composerError) setComposerError(null);
                }}
                placeholder="Paste code, links, commands, or notes to keep in your personal library..."
                autoFocus
                className="mt-1.5 w-full rounded-[10px] border border-[var(--qc-border-strong)] bg-[var(--qc-bg)] p-3.5 font-mono text-xs leading-[1.6] text-[var(--qc-fg)] placeholder:font-sans placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
              />
            </div>

            {composerError && (
              <p role="alert" className="text-xs font-medium text-[var(--qc-danger)]">
                {composerError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setNoteTitle('');
                  setNoteContent('');
                  setComposerError(null);
                  setComposerOpen(false);
                }}
                className="h-9 rounded-[8px] border border-[var(--qc-border)] px-3.5 text-xs font-medium text-[var(--qc-fg-secondary)] hover:bg-[var(--qc-raised)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingNote || !noteContent.trim() || noteBytes > MAX_BYTES}
                className="qc-btn-accent h-9 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
              >
                {savingNote ? 'Saving...' : 'Save note'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Search, Filter & Sort Toolbar */}
      <section className="qc-enter qc-enter-delay-1 mt-7 flex flex-col gap-3 border-b border-[var(--qc-border)] pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="Filter saved texts"
          className="inline-flex w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-raised)] p-0.5"
        >
          {(
            [
              { id: 'all', label: `All ${counts.all}` },
              { id: 'rooms', label: `From rooms ${counts.rooms}` },
              { id: 'personal', label: `Notes ${counts.personal}` },
              { id: 'code', label: `Code ${counts.code}` },
              { id: 'links', label: `Links ${counts.links}` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab.id)}
                className={`rounded-[6px] px-2.5 py-1 text-xs font-medium tabular-nums transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[var(--qc-surface)] text-[var(--qc-fg)] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
                    : 'text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] sm:w-64 sm:flex-none">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--qc-fg-muted)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search text, label, room code"
              aria-label="Search saved texts"
              className="h-9 w-full rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] py-1.5 pr-8 pl-8 text-xs text-[var(--qc-fg)] placeholder:text-[var(--qc-fg-muted)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute inset-y-0 right-0 flex items-center px-2.5 text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SavedSort)}
            aria-label="Sort saved texts"
            className="h-9 rounded-[8px] border border-[var(--qc-border)] bg-[var(--qc-surface)] px-3 text-xs font-medium text-[var(--qc-fg)] focus:border-[var(--qc-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--qc-accent)]/20 cursor-pointer"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="largest">Largest first</option>
          </select>
        </div>
      </section>

      {(loadError || actionError) && (
        <div
          role="alert"
          className="mt-4 rounded-[8px] border border-[var(--qc-danger)]/30 bg-[var(--qc-danger)]/10 px-3.5 py-2.5 text-xs font-medium text-[var(--qc-danger)]"
        >
          {actionError || loadError}
        </div>
      )}

      {/* Multi-Column Block Grid */}
      <section className="qc-enter qc-enter-delay-2 mt-6">
        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div
                key={idx}
                className="qc-card flex h-[228px] flex-col justify-between rounded-2xl p-4"
              >
                <div className="space-y-3">
                  <div className="h-4 w-32 rounded bg-[var(--qc-raised)]" />
                  <div className="h-24 w-full rounded-[10px] bg-[var(--qc-raised)]" />
                </div>
                <div className="h-8 w-full rounded bg-[var(--qc-raised)]" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="qc-card flex flex-col items-start justify-between gap-4 rounded-2xl p-8 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <p className="text-sm font-medium text-[var(--qc-fg)]">
                {items.length === 0
                  ? 'No saved texts yet'
                  : 'No saved blocks match your filter'}
              </p>
              <p className="text-xs text-[var(--qc-fg-muted)]">
                {items.length === 0
                  ? 'Create a personal note here or click Save Text inside any live room.'
                  : 'Try adjusting your search query or switching to All.'}
              </p>
            </div>

            {items.length === 0 ? (
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create your first note</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setSearch('');
                }}
                className="h-9 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer whitespace-nowrap shrink-0"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredItems.map((item) => {
              const kind = detectSnippetKind(item.content);
              const isCopied = copiedId === item.id;
              const isConfirming = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;

              return (
                <article
                  key={item.id}
                  className="qc-card group flex flex-col justify-between rounded-2xl p-4 transition-[border-color,transform] duration-150 hover:border-[var(--qc-border-strong)] hover:-translate-y-[1px]"
                >
                  <div>
                    {/* Block Header */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-sm font-medium text-[var(--qc-fg)]">
                          {item.roomName || 'Personal note'}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[var(--qc-fg-muted)]">
                          {item.roomCode && (
                            <>
                              <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
                                {formatRoomCode(item.roomCode)}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className="capitalize">{kind}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatSavedDate(item.createdAt)}</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setViewingItem(item)}
                        aria-label="Open full preview"
                        title="Open full preview"
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
                      >
                        <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>

                    {/* Block Content Preview */}
                    {kind === 'link' ? (
                      <div className="mt-3 flex h-[116px] items-center rounded-[10px] bg-[var(--qc-raised)]/80 px-3.5 py-3">
                        <a
                          href={item.content.trim()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-xs leading-[1.6] text-[var(--qc-accent)] underline underline-offset-2 break-all line-clamp-4 hover:opacity-85"
                        >
                          {item.content.trim()}
                        </a>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setViewingItem(item)}
                        className="mt-3 block h-[116px] w-full overflow-hidden rounded-[10px] bg-[var(--qc-raised)]/80 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--qc-raised)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--qc-accent)]/40"
                      >
                        <pre className="font-mono text-[11.5px] leading-[1.6] text-[var(--qc-fg)] whitespace-pre-wrap break-words line-clamp-5">
                          {item.content}
                        </pre>
                      </button>
                    )}
                  </div>

                  {/* Block Footer Actions */}
                  <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[var(--qc-border)] pt-3">
                    <span className="font-mono text-[11px] text-[var(--qc-fg-muted)] tabular-nums">
                      {formatBytes(item.sizeBytes)}
                    </span>

                    <div className="flex items-center gap-1">
                      {uploadTarget && onSelectForBoard ? (
                        <button
                          type="button"
                          disabled={uploadingId !== null}
                          onClick={() => void handleUploadItem(item)}
                          className="qc-btn-accent inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[var(--qc-accent)] px-2.5 text-[11px] font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="h-3 w-3" strokeWidth={1.7} aria-hidden="true" />
                          <span>
                            {uploadingId === item.id ? 'Uploading...' : 'Upload to board'}
                          </span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => void handleCopy(item)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-2.5 text-[11px] font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {isCopied ? (
                          <Check className="h-3 w-3 text-[var(--qc-positive)]" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" strokeWidth={1.6} aria-hidden="true" />
                        )}
                        <span>{isCopied ? 'Copied' : 'Copy'}</span>
                      </button>

                      {!uploadTarget && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDownload(item)}
                            aria-label="Download as text file"
                            title="Download .txt"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] transition-colors cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                          </button>

                          {isConfirming ? (
                            <span className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[var(--qc-danger)]/35 bg-[var(--qc-danger)]/10 px-2 text-[11px]">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleConfirmDelete(item.id)}
                                className="font-semibold text-[var(--qc-danger)] hover:underline disabled:opacity-50 cursor-pointer"
                              >
                                {isDeleting ? '...' : 'Yes'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-[var(--qc-fg-muted)] hover:text-[var(--qc-fg)] cursor-pointer"
                              >
                                No
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label="Delete saved text"
                              title="Delete"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-[7px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-danger)] transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Full Snippet Viewer Modal */}
      {viewingItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="saved-preview-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewingItem(null);
          }}
        >
          <div className="qc-enter flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[var(--qc-border)] px-5 py-4">
              <div className="min-w-0">
                <h2
                  id="saved-preview-title"
                  className="truncate font-display text-base font-semibold text-[var(--qc-fg)]"
                >
                  {viewingItem.roomName || 'Personal note'}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[var(--qc-fg-muted)]">
                  {viewingItem.roomCode && (
                    <>
                      <span className="font-mono font-medium text-[var(--qc-accent)] tabular-nums">
                        {formatRoomCode(viewingItem.roomCode)}
                      </span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="capitalize">{detectSnippetKind(viewingItem.content)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatSavedDateTime(viewingItem.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatBytes(viewingItem.sizeBytes)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setViewingItem(null)}
                aria-label="Close preview"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--qc-fg-muted)] hover:bg-[var(--qc-raised)] hover:text-[var(--qc-fg)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {detectSnippetKind(viewingItem.content) === 'link' ? (
                <a
                  href={viewingItem.content.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-sm text-[var(--qc-accent)] underline underline-offset-2 break-all hover:opacity-85"
                >
                  {viewingItem.content.trim()}
                </a>
              ) : (
                <pre className="rounded-[10px] border border-[var(--qc-border)] bg-[var(--qc-raised)]/70 p-4 font-mono text-xs leading-[1.65] text-[var(--qc-fg)] whitespace-pre-wrap break-words">
                  {viewingItem.content}
                </pre>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--qc-border)] px-5 py-3.5">
              <button
                type="button"
                disabled={deletingId === viewingItem.id}
                onClick={() => void handleConfirmDelete(viewingItem.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] px-3 text-xs font-medium text-[var(--qc-danger)] hover:bg-[var(--qc-danger)]/10 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>{deletingId === viewingItem.id ? 'Deleting...' : 'Delete'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownload(viewingItem)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] px-3.5 text-xs font-medium text-[var(--qc-fg)] hover:bg-[var(--qc-raised)] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  <span>Download .txt</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(viewingItem)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-[8px] px-4 text-xs font-medium cursor-pointer ${
                    uploadTarget && onSelectForBoard
                      ? 'border border-[var(--qc-border-strong)] bg-[var(--qc-surface)] text-[var(--qc-fg)] hover:bg-[var(--qc-raised)]'
                      : 'qc-btn-accent bg-[var(--qc-accent)] text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)]'
                  }`}
                >
                  {copiedId === viewingItem.id ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                  )}
                  <span>{copiedId === viewingItem.id ? 'Copied' : 'Copy text'}</span>
                </button>

                {uploadTarget && onSelectForBoard && (
                  <button
                    type="button"
                    disabled={uploadingId !== null}
                    onClick={() => void handleUploadItem(viewingItem)}
                    className="qc-btn-accent inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--qc-accent)] px-4 text-xs font-medium text-[var(--qc-accent-fg)] hover:bg-[var(--qc-accent-hover)] disabled:opacity-50 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                    <span>
                      {uploadingId === viewingItem.id ? 'Uploading...' : 'Upload to board'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
