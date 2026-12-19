import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '../lib/deviceSearch';
import { GoogleTasksAuthError } from '../lib/googleTasks';
import {
  createCalendarEvent,
  createDriveTextFile,
  deleteCalendarEvent,
  deleteDriveFile,
  fetchCalendarEvents,
  fetchDriveFiles,
  fetchGmailMessages,
  formatDriveMimeLabel,
  readDriveFileText,
  sendGmailMessage,
  validateCalendarEventInput,
  validateEmailComposeInput,
  type CalendarEventItem,
  type DriveFileItem,
  type GmailMessageSummary,
} from '../lib/googleWorkspace';
import { ConfirmActionModal } from './ConfirmActionModal';
import { GoogleSignInButton } from './GoogleSignInButton';
import { GoogleTasksView } from './GoogleTasksView';

interface GoogleWorkspaceViewProps {
  googleAccessToken: string | null;
  onRequestGoogleSignIn: () => Promise<string | null>;
  onClearGoogleToken: () => void;
  onPrioritizeInWorkspace: (prompt: string, contextBrief: string) => void;
  externalCreateTrigger?: number;
}

type WorkspaceSubTab = 'tasks' | 'gmail' | 'drive' | 'calendar';

type PendingWorkspaceMutation =
  | { kind: 'send_email'; to: string; subject: string; body: string }
  | { kind: 'create_event'; summary: string; date: string; startTime: string; endTime: string; description?: string; location?: string }
  | { kind: 'delete_event'; event: CalendarEventItem }
  | { kind: 'create_drive'; name: string; content: string; convertToGoogleDoc: boolean }
  | { kind: 'delete_drive'; file: DriveFileItem };

export function GoogleWorkspaceView({
  googleAccessToken,
  onRequestGoogleSignIn,
  onClearGoogleToken,
  onPrioritizeInWorkspace,
  externalCreateTrigger = 0,
}: GoogleWorkspaceViewProps) {
  const [subTab, setSubTab] = useState<WorkspaceSubTab>('tasks');
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Gmail state
  const [gmailQuery, setGmailQuery] = useState('');
  const [emails, setEmails] = useState<GmailMessageSummary[]>([]);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [loadingEmails, setLoadingEmails] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  // Drive state
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [selectedDriveFile, setSelectedDriveFile] = useState<DriveFileItem | null>(null);
  const [drivePreviewText, setDrivePreviewText] = useState('');
  const [loadingDrive, setLoadingDrive] = useState(false);
  const [loadingDrivePreview, setLoadingDrivePreview] = useState(false);
  const [createDriveOpen, setCreateDriveOpen] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileContent, setNewFileContent] = useState('');
  const [newFileAsDoc, setNewFileAsDoc] = useState(true);

  // Calendar state
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [loadingCalendar, setLoadingCalendar] = useState(false);
  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [eventSummary, setEventSummary] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eventStart, setEventStart] = useState('10:00');
  const [eventEnd, setEventEnd] = useState('10:30');
  const [eventLocation, setEventLocation] = useState('');
  const [eventDesc, setEventDesc] = useState('');

  // Confirmation dialog
  const [pendingMutation, setPendingMutation] = useState<PendingWorkspaceMutation | null>(null);
  const [busyMutation, setBusyMutation] = useState(false);

  const handleAuthError = useCallback(
    (err: unknown, fallback: string) => {
      if (err instanceof GoogleTasksAuthError) {
        onClearGoogleToken();
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : fallback);
      }
    },
    [onClearGoogleToken],
  );

  const loadEmails = useCallback(
    async (token: string, q = gmailQuery) => {
      setLoadingEmails(true);
      setError(null);
      try {
        const list = await fetchGmailMessages(token, q, 15);
        setEmails(list);
        if (list.length > 0) setSelectedEmailId((prev) => prev ?? list[0].id);
      } catch (err) {
        handleAuthError(err, 'Unable to load Gmail messages.');
      } finally {
        setLoadingEmails(false);
      }
    },
    [gmailQuery, handleAuthError],
  );

  const loadDrive = useCallback(
    async (token: string, q = driveQuery) => {
      setLoadingDrive(true);
      setError(null);
      try {
        const list = await fetchDriveFiles(token, q, 25);
        setDriveFiles(list);
      } catch (err) {
        handleAuthError(err, 'Unable to load Google Drive files.');
      } finally {
        setLoadingDrive(false);
      }
    },
    [driveQuery, handleAuthError],
  );

  const loadCalendar = useCallback(
    async (token: string) => {
      setLoadingCalendar(true);
      setError(null);
      try {
        const list = await fetchCalendarEvents(token, 20);
        setEvents(list);
      } catch (err) {
        handleAuthError(err, 'Unable to load Google Calendar events.');
      } finally {
        setLoadingCalendar(false);
      }
    },
    [handleAuthError],
  );

  useEffect(() => {
    if (!googleAccessToken) return;
    if (subTab === 'gmail' && emails.length === 0) void loadEmails(googleAccessToken);
    if (subTab === 'drive' && driveFiles.length === 0) void loadDrive(googleAccessToken);
    if (subTab === 'calendar' && events.length === 0) void loadCalendar(googleAccessToken);
  }, [googleAccessToken, subTab, emails.length, driveFiles.length, events.length, loadEmails, loadDrive, loadCalendar]);

  useEffect(() => {
    if (!externalCreateTrigger || !googleAccessToken) return;
    if (subTab === 'gmail') setComposeOpen(true);
    if (subTab === 'drive') setCreateDriveOpen(true);
    if (subTab === 'calendar') setCreateEventOpen(true);
  }, [externalCreateTrigger, googleAccessToken, subTab]);

  const handleConnect = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await onRequestGoogleSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed or was cancelled.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleOpenDriveFile = async (file: DriveFileItem) => {
    if (!googleAccessToken) return;
    setSelectedDriveFile(file);
    setDrivePreviewText('');
    setLoadingDrivePreview(true);
    try {
      const content = await readDriveFileText(googleAccessToken, file);
      setDrivePreviewText(content.slice(0, 12000));
    } catch (err) {
      handleAuthError(err, 'Unable to read Google Drive file.');
    } finally {
      setLoadingDrivePreview(false);
    }
  };

  const handleConfirmMutation = async () => {
    if (!pendingMutation || !googleAccessToken) return;
    setBusyMutation(true);
    setError(null);
    setNotice(null);
    try {
      switch (pendingMutation.kind) {
        case 'send_email': {
          await sendGmailMessage(googleAccessToken, pendingMutation);
          setNotice(`Email sent to ${pendingMutation.to}.`);
          setComposeOpen(false);
          setEmailTo('');
          setEmailSubject('');
          setEmailBody('');
          void loadEmails(googleAccessToken);
          break;
        }
        case 'create_event': {
          const created = await createCalendarEvent(googleAccessToken, pendingMutation);
          setEvents((prev) => [...prev, created]);
          setNotice(`Scheduled "${created.summary}" on Google Calendar.`);
          setCreateEventOpen(false);
          setEventSummary('');
          setEventDesc('');
          setEventLocation('');
          break;
        }
        case 'delete_event': {
          await deleteCalendarEvent(googleAccessToken, pendingMutation.event.id);
          setEvents((prev) => prev.filter((e) => e.id !== pendingMutation.event.id));
          setNotice(`Deleted calendar event "${pendingMutation.event.summary}".`);
          break;
        }
        case 'create_drive': {
          const created = await createDriveTextFile(googleAccessToken, pendingMutation);
          setDriveFiles((prev) => [created, ...prev]);
          setNotice(`Saved "${created.name}" to Google Drive.`);
          setCreateDriveOpen(false);
          setNewFileName('');
          setNewFileContent('');
          break;
        }
        case 'delete_drive': {
          await deleteDriveFile(googleAccessToken, pendingMutation.file.id);
          setDriveFiles((prev) => prev.filter((f) => f.id !== pendingMutation.file.id));
          if (selectedDriveFile?.id === pendingMutation.file.id) {
            setSelectedDriveFile(null);
            setDrivePreviewText('');
          }
          setNotice(`Removed "${pendingMutation.file.name}" from Google Drive.`);
          break;
        }
      }
      setPendingMutation(null);
    } catch (err) {
      handleAuthError(err, 'Workspace action failed.');
      setPendingMutation(null);
    } finally {
      setBusyMutation(false);
    }
  };

  const selectedEmail = emails.find((m) => m.id === selectedEmailId) ?? emails[0] ?? null;

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 py-5">
      <div className="max-w-6xl mx-auto space-y-4">
        <h1 className="sr-only">Google Workspace</h1>
        {/* Sub-Navigation Bar */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
          <div role="tablist" aria-label="Google Workspace apps" className="flex flex-nowrap sm:flex-wrap items-center gap-1 overflow-x-auto max-w-full pb-0.5 sm:pb-0">
            {[
              { id: 'tasks' as const, label: 'Google Tasks', icon: CheckSquare },
              { id: 'gmail' as const, label: 'Gmail', icon: Mail },
              { id: 'drive' as const, label: 'Drive & Docs', icon: HardDrive },
              { id: 'calendar' as const, label: 'Calendar', icon: CalendarIcon },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#1D4ED8]/10 text-[#1D4ED8] dark:bg-[#3B82F6]/15 dark:text-[#93C5FD] font-semibold'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {tab.label}
                </button>
              );
            })}
          </div>
          {googleAccessToken && subTab !== 'tasks' && (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              All sends, edits, and deletions require your confirmation
            </span>
          )}
        </div>

        {error && subTab !== 'tasks' && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl text-sm text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {notice && subTab !== 'tasks' && (
          <div className="flex items-start gap-2.5 px-4 py-3 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl text-sm text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {/* TASKS TAB */}
        {subTab === 'tasks' && (
          <GoogleTasksView
            googleAccessToken={googleAccessToken}
            onRequestGoogleSignIn={onRequestGoogleSignIn}
            onClearGoogleToken={onClearGoogleToken}
            onPrioritizeInWorkspace={onPrioritizeInWorkspace}
            externalCreateTrigger={externalCreateTrigger}
          />
        )}

        {/* DISCONNECTED STATE FOR GMAIL / DRIVE / CALENDAR */}
        {subTab !== 'tasks' && !googleAccessToken && (
          <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 sm:p-8 text-center space-y-5">
            <img
              src="/src/assets/images/kova_google_sync_1797648789848.jpg"
              alt="Connected Google Workspace tools illustration"
              className="w-full max-w-[260px] h-40 object-contain mx-auto rounded-xl dark:opacity-90"
            />
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-zinc-100">
                Connect Google Workspace
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed">
                Sign in with Google to bring your real inbox, documents, schedule, and task lists into Kova with confirmation before every change.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 max-w-sm mx-auto text-left text-xs text-zinc-600 dark:text-zinc-300">
              <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Gmail</span>
                Read, triage &amp; send
              </div>
              <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Drive &amp; Docs</span>
                Browse &amp; save files
              </div>
              <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Calendar</span>
                Review &amp; plan events
              </div>
              <div className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-[#111114] border border-zinc-200/70 dark:border-zinc-800">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 block">Tasks</span>
                Sync &amp; prioritize lists
              </div>
            </div>
            <div className="flex justify-center">
              <GoogleSignInButton
                label={signingIn ? 'Connecting Google…' : 'Sign in with Google'}
                disabled={signingIn}
                onClick={() => void handleConnect()}
              />
            </div>
          </div>
        )}

        {/* GMAIL TAB */}
        {subTab === 'gmail' && googleAccessToken && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadEmails(googleAccessToken, gmailQuery);
                }}
                className="flex items-center gap-2 flex-1 min-w-[240px]"
              >
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="text"
                    value={gmailQuery}
                    onChange={(e) => setGmailQuery(e.target.value)}
                    placeholder="Search Gmail (e.g. from:client, invoice, is:unread)..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => void loadEmails(googleAccessToken, gmailQuery)}
                  aria-label="Refresh Gmail inbox"
                  className="p-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingEmails ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              </form>

              <button
                type="button"
                onClick={() => setComposeOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Compose Email
              </button>
            </div>

            {composeOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const checked = validateEmailComposeInput({
                    to: emailTo,
                    subject: emailSubject,
                    body: emailBody,
                  });
                  if (!checked.ok || !checked.data) {
                    setError(checked.error || 'Check email fields.');
                    return;
                  }
                  setPendingMutation({ kind: 'send_email', ...checked.data });
                }}
                className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="email"
                    required
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="Recipient email (e.g. alex@company.com)"
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    placeholder="Email subject"
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                </div>
                <textarea
                  rows={4}
                  required
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Write your email message..."
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setComposeOpen(false)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    Review &amp; Send
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[520px] overflow-y-auto">
                {loadingEmails && emails.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2" aria-hidden="true" />
                    Loading inbox…
                  </div>
                ) : emails.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    No matching Gmail messages found.
                  </div>
                ) : (
                  emails.map((msg) => (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => setSelectedEmailId(msg.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        msg.id === selectedEmail?.id
                          ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/15'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                          {msg.from}
                        </span>
                        {msg.unread && (
                          <span className="text-xs font-semibold text-[#1D4ED8] dark:text-[#60A5FA] shrink-0">
                            Unread
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate mt-0.5">
                        {msg.subject}
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                        {msg.snippet}
                      </div>
                    </button>
                  ))
                )}
              </div>

              <div className="lg:col-span-7 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5">
                {selectedEmail ? (
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                      <div className="min-w-0 space-y-0.5">
                        <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                          {selectedEmail.subject}
                        </h3>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          From {selectedEmail.from} · {selectedEmail.date}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onPrioritizeInWorkspace(
                            `Summarize this email and draft the best next reply or action items: "${selectedEmail.subject}"`,
                            `From: ${selectedEmail.from}\nSubject: ${selectedEmail.subject}\n\n${selectedEmail.bodyText.slice(0, 3000)}`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-[#93C5FD] bg-[#1D4ED8]/10 hover:bg-[#1D4ED8]/15 rounded-lg shrink-0 cursor-pointer"
                      >
                        Draft with Kova
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <pre className="text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap break-words font-sans leading-relaxed max-h-[380px] overflow-y-auto">
                      {selectedEmail.bodyText || selectedEmail.snippet}
                    </pre>
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-zinc-500">
                    Select an email to read or draft a reply with Kova.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* DRIVE & DOCS TAB */}
        {subTab === 'drive' && googleAccessToken && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loadDrive(googleAccessToken, driveQuery);
                }}
                className="flex items-center gap-2 flex-1 min-w-[240px]"
              >
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="text"
                    value={driveQuery}
                    onChange={(e) => setDriveQuery(e.target.value)}
                    placeholder="Search Google Drive files & Docs..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg cursor-pointer"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => void loadDrive(googleAccessToken, driveQuery)}
                  aria-label="Refresh Drive files"
                  className="p-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingDrive ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
              </form>

              <button
                type="button"
                onClick={() => setCreateDriveOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                New Doc / Note in Drive
              </button>
            </div>

            {createDriveOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newFileName.trim()) {
                    setError('Document name is required.');
                    return;
                  }
                  setPendingMutation({
                    kind: 'create_drive',
                    name: newFileName.trim(),
                    content: newFileContent,
                    convertToGoogleDoc: newFileAsDoc,
                  });
                }}
                className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    required
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="Document title (e.g. Sprint Plan Q4)"
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                  <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newFileAsDoc}
                      onChange={(e) => setNewFileAsDoc(e.target.checked)}
                      className="accent-[#1D4ED8]"
                    />
                    Save as Google Doc
                  </label>
                </div>
                <textarea
                  rows={4}
                  value={newFileContent}
                  onChange={(e) => setNewFileContent(e.target.value)}
                  placeholder="Write content to store in Google Drive..."
                  className="w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateDriveOpen(false)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                  >
                    Save to Google Drive
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[520px] overflow-y-auto">
                {loadingDrive && driveFiles.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2" aria-hidden="true" />
                    Loading Drive files…
                  </div>
                ) : driveFiles.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">No Drive files found.</div>
                ) : (
                  driveFiles.map((file) => (
                    <div
                      key={file.id}
                      className={`flex items-center justify-between gap-2 px-4 py-3 ${
                        selectedDriveFile?.id === file.id
                          ? 'bg-[#1D4ED8]/8 dark:bg-[#3B82F6]/15'
                          : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleOpenDriveFile(file)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        {file.isFolder ? (
                          <FolderOpen className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                        ) : (
                          <FileText className="w-4 h-4 text-zinc-400 shrink-0" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {file.name}
                          </div>
                          <div className="text-xs text-zinc-500 dark:text-zinc-400">
                            {formatDriveMimeLabel(file.mimeType)}
                            {file.sizeBytes ? ` · ${formatBytes(file.sizeBytes)}` : ''}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingMutation({ kind: 'delete_drive', file })}
                        aria-label={`Delete ${file.name}`}
                        className="p-1.5 text-zinc-400 hover:text-red-600 rounded-md cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              <div className="lg:col-span-7 bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5">
                {selectedDriveFile ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate">
                          {selectedDriveFile.name}
                        </h3>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {formatDriveMimeLabel(selectedDriveFile.mimeType)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectedDriveFile.webViewLink && (
                          <a
                            href={selectedDriveFile.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-zinc-200 dark:border-zinc-700 rounded-lg hover:bg-zinc-50 dark:hover:bg-zinc-800"
                          >
                            Open
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onPrioritizeInWorkspace(
                              `Analyze the Google Drive document "${selectedDriveFile.name}" and extract key takeaways and action items.`,
                              `Google Drive File: ${selectedDriveFile.name}\n\n${drivePreviewText.slice(0, 3500)}`,
                            )
                          }
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] dark:text-[#93C5FD] bg-[#1D4ED8]/10 hover:bg-[#1D4ED8]/15 rounded-lg cursor-pointer"
                        >
                          Analyze in Kova
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {loadingDrivePreview ? (
                      <div className="py-12 text-center text-xs text-zinc-500">
                        <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2" aria-hidden="true" />
                        Exporting preview…
                      </div>
                    ) : (
                      <pre className="text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap break-words font-mono leading-relaxed max-h-[380px] overflow-y-auto">
                        {drivePreviewText || '(Empty document)'}
                      </pre>
                    )}
                  </div>
                ) : (
                  <div className="py-16 text-center text-xs text-zinc-500">
                    Select any Google Doc, Sheet, or file to read or analyze with Kova.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* CALENDAR TAB */}
        {subTab === 'calendar' && googleAccessToken && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Upcoming Google Calendar Events
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadCalendar(googleAccessToken)}
                  aria-label="Refresh Calendar"
                  className="p-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#18181B] cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingCalendar ? 'animate-spin' : ''}`} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setCreateEventOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Schedule Event
                </button>
              </div>
            </div>

            {createEventOpen && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const checked = validateCalendarEventInput({
                    summary: eventSummary,
                    date: eventDate,
                    startTime: eventStart,
                    endTime: eventEnd,
                    description: eventDesc,
                    location: eventLocation,
                  });
                  if (!checked.ok) {
                    setError(checked.error || 'Invalid event details.');
                    return;
                  }
                  setPendingMutation({
                    kind: 'create_event',
                    summary: eventSummary.trim(),
                    date: eventDate,
                    startTime: eventStart,
                    endTime: eventEnd,
                    description: eventDesc.trim() || undefined,
                    location: eventLocation.trim() || undefined,
                  });
                }}
                className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    value={eventSummary}
                    onChange={(e) => setEventSummary(e.target.value)}
                    placeholder="Event title"
                    className="sm:col-span-2 px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      type="time"
                      required
                      value={eventStart}
                      onChange={(e) => setEventStart(e.target.value)}
                      className="flex-1 px-2 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                    />
                    <span className="text-xs text-zinc-400">–</span>
                    <input
                      type="time"
                      required
                      value={eventEnd}
                      onChange={(e) => setEventEnd(e.target.value)}
                      className="flex-1 px-2 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={eventLocation}
                    onChange={(e) => setEventLocation(e.target.value)}
                    placeholder="Location or video link (optional)"
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                  <input
                    type="text"
                    value={eventDesc}
                    onChange={(e) => setEventDesc(e.target.value)}
                    placeholder="Agenda / notes (optional)"
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateEventOpen(false)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg cursor-pointer"
                  >
                    Review &amp; Schedule
                  </button>
                </div>
              </form>
            )}

            <div className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl divide-y divide-zinc-100 dark:divide-zinc-800">
              {loadingCalendar && events.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  <Loader2 className="w-4 h-4 animate-spin mx-auto mb-2" aria-hidden="true" />
                  Loading Calendar…
                </div>
              ) : events.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">No upcoming events found.</div>
              ) : (
                events.map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {ev.summary}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        {ev.startIso ? new Date(ev.startIso).toLocaleString() : 'All day'}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onPrioritizeInWorkspace(
                            `Prepare an agenda and follow-up checklist for my calendar event "${ev.summary}".`,
                            `Event: ${ev.summary}\nTime: ${ev.startIso}\nLocation: ${ev.location || 'N/A'}\nNotes: ${ev.description || 'None'}`,
                          )
                        }
                        className="px-2.5 py-1 text-xs font-medium text-[#1D4ED8] dark:text-[#93C5FD] hover:underline cursor-pointer"
                      >
                        Prep Brief
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingMutation({ kind: 'delete_event', event: ev })}
                        aria-label={`Delete event ${ev.summary}`}
                        className="p-1.5 text-zinc-400 hover:text-red-600 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Mandatory User Confirmation Dialog for Every Workspace Mutation */}
      <ConfirmActionModal
        open={Boolean(pendingMutation)}
        title={
          pendingMutation?.kind === 'send_email'
            ? 'Send Email via Gmail'
            : pendingMutation?.kind === 'create_event'
              ? 'Schedule Calendar Event'
              : pendingMutation?.kind === 'delete_event'
                ? 'Delete Calendar Event'
                : pendingMutation?.kind === 'create_drive'
                  ? 'Save File to Google Drive'
                  : 'Delete Google Drive File'
        }
        description={
          pendingMutation?.kind === 'send_email'
            ? `Send this email to ${pendingMutation.to}?`
            : pendingMutation?.kind === 'create_event'
              ? `Create "${pendingMutation.summary}" on ${pendingMutation.date} (${pendingMutation.startTime}–${pendingMutation.endTime})?`
              : pendingMutation?.kind === 'delete_event'
                ? `Delete "${pendingMutation.event.summary}" from your Google Calendar?`
                : pendingMutation?.kind === 'create_drive'
                  ? `Create "${pendingMutation.name}" in Google Drive?`
                  : pendingMutation?.kind === 'delete_drive'
                    ? `Delete "${pendingMutation.file.name}" from Google Drive?`
                    : ''
        }
        details={
          pendingMutation?.kind === 'send_email'
            ? [`To: ${pendingMutation.to}`, `Subject: ${pendingMutation.subject}`]
            : undefined
        }
        variant={
          pendingMutation?.kind === 'delete_event' || pendingMutation?.kind === 'delete_drive'
            ? 'danger'
            : 'primary'
        }
        confirmLabel={
          pendingMutation?.kind === 'send_email'
            ? 'Send Email'
            : pendingMutation?.kind === 'create_event'
              ? 'Create Event'
              : pendingMutation?.kind === 'create_drive'
                ? 'Save File'
                : 'Delete'
        }
        busy={busyMutation}
        onConfirm={() => void handleConfirmMutation()}
        onCancel={() => setPendingMutation(null)}
      />
    </div>
  );
}
