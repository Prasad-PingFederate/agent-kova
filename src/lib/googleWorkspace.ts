import { GoogleTasksAuthError } from './googleTasks';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  bodyText: string;
  unread: boolean;
  isSent?: boolean;
  rfcMessageId?: string;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
  allDay: boolean;
  htmlLink?: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  sizeBytes?: number;
  webViewLink?: string;
  isFolder: boolean;
}

export function validateEmailComposeInput(input: {
  to: string;
  subject: string;
  body: string;
}): { ok: boolean; error?: string; data?: { to: string; subject: string; body: string } } {
  const to = (input.to ?? '').trim();
  const subject = (input.subject ?? '').trim();
  const body = (input.body ?? '').trim();

  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { ok: false, error: 'Enter a valid recipient email address.' };
  }
  if (/[\r\n]/.test(to) || /[\r\n]/.test(subject)) {
    return { ok: false, error: 'Email recipient and subject cannot contain line breaks.' };
  }
  if (!subject) {
    return { ok: false, error: 'Email subject is required.' };
  }
  if (subject.length > 250) {
    return { ok: false, error: 'Subject must be 250 characters or fewer.' };
  }
  if (!body) {
    return { ok: false, error: 'Email body cannot be empty.' };
  }
  return { ok: true, data: { to, subject, body: body.slice(0, 20000) } };
}

export function encodeBase64UrlUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64UrlUtf8(encoded: string): string {
  if (!encoded) return '';
  try {
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + '='.repeat(padLength);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function sanitizeRfcHeaderValue(value?: string): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

export function buildRfc2822RawEmail(input: {
  to: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const lines = [
    `To: ${sanitizeRfcHeaderValue(input.to)}`,
    `Subject: ${sanitizeRfcHeaderValue(input.subject)}`,
  ];
  const inReplyTo = sanitizeRfcHeaderValue(input.inReplyTo);
  const references = sanitizeRfcHeaderValue(input.references);
  if (inReplyTo) {
    lines.push(`In-Reply-To: ${inReplyTo}`);
  }
  if (references || inReplyTo) {
    lines.push(`References: ${references || inReplyTo}`);
  }
  lines.push(
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    input.body,
  );
  return encodeBase64UrlUtf8(lines.join('\r\n'));
}

export function validateCalendarEventInput(input: {
  summary: string;
  date: string;
  startTime: string;
  endTime: string;
  description?: string;
  location?: string;
}): {
  ok: boolean;
  error?: string;
  data?: {
    summary: string;
    startDateTime: string;
    endDateTime: string;
    description?: string;
    location?: string;
  };
} {
  const summary = (input.summary ?? '').trim();
  const date = (input.date ?? '').trim();
  const startTime = (input.startTime ?? '').trim();
  const endTime = (input.endTime ?? '').trim();

  if (!summary) {
    return { ok: false, error: 'Event title is required.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ok: false, error: 'Date must use YYYY-MM-DD format.' };
  }
  if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    return { ok: false, error: 'Start and end times must use HH:MM (24-hour) format.' };
  }
  if (endTime <= startTime) {
    return { ok: false, error: 'End time must be after start time.' };
  }

  const startLocal = new Date(`${date}T${startTime}:00`);
  const endLocal = new Date(`${date}T${endTime}:00`);
  if (Number.isNaN(startLocal.getTime()) || Number.isNaN(endLocal.getTime())) {
    return { ok: false, error: 'Invalid calendar date or time.' };
  }

  return {
    ok: true,
    data: {
      summary: summary.slice(0, 180),
      startDateTime: startLocal.toISOString(),
      endDateTime: endLocal.toISOString(),
      description: (input.description ?? '').trim().slice(0, 2000) || undefined,
      location: (input.location ?? '').trim().slice(0, 200) || undefined,
    },
  };
}

export function formatDriveMimeLabel(mimeType: string): string {
  switch (mimeType) {
    case 'application/vnd.google-apps.folder':
      return 'Folder';
    case 'application/vnd.google-apps.document':
      return 'Google Doc';
    case 'application/vnd.google-apps.spreadsheet':
      return 'Google Sheet';
    case 'application/vnd.google-apps.presentation':
      return 'Google Slides';
    case 'application/pdf':
      return 'PDF';
    default:
      if (mimeType.startsWith('image/')) return 'Image';
      if (mimeType.startsWith('text/')) return 'Text';
      return 'File';
  }
}

async function googleApiFetch<T>(
  accessToken: string,
  url: string,
  init: RequestInit = {},
  serviceLabel = 'Google Workspace',
): Promise<T> {
  if (!accessToken) {
    throw new GoogleTasksAuthError(`Sign in with Google to access ${serviceLabel}.`, 401);
  }
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 401 || res.status === 403) {
    throw new GoogleTasksAuthError(
      `${serviceLabel} permission expired or missing. Sign in with Google again to grant updated permissions.`,
      res.status,
    );
  }
  if (res.status === 204) {
    return undefined as T;
  }
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const errJson = contentType.includes('application/json')
      ? await res.json().catch(() => ({}))
      : {};
    const msg =
      typeof (errJson as { error?: { message?: string } })?.error?.message === 'string'
        ? (errJson as { error: { message: string } }).error.message
        : `${serviceLabel} request failed (${res.status}).`;
    throw new Error(msg);
  }
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

interface GmailPartPayload {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPartPayload[];
}

function extractPlainBodyFromPayload(payload?: GmailPartPayload): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64UrlUtf8(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const nested = extractPlainBodyFromPayload(part);
      if (nested) return nested;
    }
  }
  if (payload.body?.data) {
    return decodeBase64UrlUtf8(payload.body.data);
  }
  return '';
}

export async function fetchGmailMessages(
  accessToken: string,
  query = '',
  maxResults = 15,
): Promise<GmailMessageSummary[]> {
  const qs = new URLSearchParams({
    maxResults: String(Math.min(25, Math.max(1, maxResults))),
    ...(query.trim() ? { q: query.trim() } : {}),
  });
  const listData = await googleApiFetch<{
    messages?: Array<{ id: string; threadId?: string }>;
  }>(accessToken, `${GMAIL_API_BASE}/messages?${qs.toString()}`, {}, 'Gmail');

  const ids = (listData.messages ?? []).slice(0, maxResults);
  if (ids.length === 0) return [];

  const details = await Promise.all(
    ids.map((m) =>
      googleApiFetch<{
        id: string;
        threadId?: string;
        snippet?: string;
        labelIds?: string[];
        payload?: GmailPartPayload & {
          headers?: Array<{ name?: string; value?: string }>;
        };
      }>(accessToken, `${GMAIL_API_BASE}/messages/${encodeURIComponent(m.id)}?format=full`, {}, 'Gmail'),
    ),
  );

  return details.map((msg) => {
    const headers = msg.payload?.headers ?? [];
    const headerVal = (name: string) =>
      headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
    const bodyText = extractPlainBodyFromPayload(msg.payload) || msg.snippet || '';
    const labels = Array.isArray(msg.labelIds) ? msg.labelIds : [];
    return {
      id: msg.id,
      threadId: msg.threadId ?? msg.id,
      subject: headerVal('Subject') || '(No subject)',
      from: headerVal('From') || 'Unknown sender',
      to: headerVal('To') || '',
      date: headerVal('Date') || '',
      snippet: msg.snippet ?? '',
      bodyText: bodyText.slice(0, 8000),
      unread: labels.includes('UNREAD'),
      isSent: labels.includes('SENT'),
      rfcMessageId: headerVal('Message-ID') || headerVal('Message-Id') || undefined,
    };
  });
}

export async function fetchGmailThread(
  accessToken: string,
  threadId: string,
): Promise<GmailMessageSummary[]> {
  const cleanId = threadId.trim();
  if (!cleanId) return [];
  const data = await googleApiFetch<{
    id: string;
    messages?: Array<{
      id: string;
      threadId?: string;
      snippet?: string;
      labelIds?: string[];
      payload?: GmailPartPayload & {
        headers?: Array<{ name?: string; value?: string }>;
      };
    }>;
  }>(accessToken, `${GMAIL_API_BASE}/threads/${encodeURIComponent(cleanId)}?format=full`, {}, 'Gmail');

  return (data.messages ?? []).map((msg) => {
    const headers = msg.payload?.headers ?? [];
    const headerVal = (name: string) =>
      headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
    const bodyText = extractPlainBodyFromPayload(msg.payload) || msg.snippet || '';
    const labels = Array.isArray(msg.labelIds) ? msg.labelIds : [];
    return {
      id: msg.id,
      threadId: msg.threadId ?? data.id,
      subject: headerVal('Subject') || '(No subject)',
      from: headerVal('From') || 'Unknown sender',
      to: headerVal('To') || '',
      date: headerVal('Date') || '',
      snippet: msg.snippet ?? '',
      bodyText: bodyText.slice(0, 8000),
      unread: labels.includes('UNREAD'),
      isSent: labels.includes('SENT'),
      rfcMessageId: headerVal('Message-ID') || headerVal('Message-Id') || undefined,
    };
  });
}

export async function sendGmailMessage(
  accessToken: string,
  input: {
    to: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
  },
): Promise<{ id: string; threadId?: string }> {
  const checked = validateEmailComposeInput(input);
  if (!checked.ok || !checked.data) {
    throw new Error(checked.error || 'Invalid email fields.');
  }
  const raw = buildRfc2822RawEmail({
    ...checked.data,
    inReplyTo: input.inReplyTo,
    references: input.references,
  });
  const payload: { raw: string; threadId?: string } = { raw };
  const cleanThreadId = (input.threadId ?? '').replace(/[\r\n\s]+/g, '');
  if (cleanThreadId) {
    payload.threadId = cleanThreadId;
  }
  return googleApiFetch<{ id: string; threadId?: string }>(
    accessToken,
    `${GMAIL_API_BASE}/messages/send`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    'Gmail',
  );
}

export async function fetchCalendarEvents(
  accessToken: string,
  maxResults = 20,
): Promise<CalendarEventItem[]> {
  const timeMin = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const qs = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin,
    maxResults: String(Math.min(40, maxResults)),
  });
  const data = await googleApiFetch<{
    items?: Array<{
      id?: string;
      summary?: string;
      description?: string;
      location?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
    }>;
  }>(accessToken, `${CALENDAR_API_BASE}/events?${qs.toString()}`, {}, 'Google Calendar');

  return (data.items ?? [])
    .filter((item): item is Required<Pick<typeof item, 'id'>> & typeof item => Boolean(item.id))
    .map((item) => {
      const startIso = item.start?.dateTime ?? item.start?.date ?? '';
      const endIso = item.end?.dateTime ?? item.end?.date ?? '';
      const allDay = Boolean(item.start?.date && !item.start?.dateTime);
      return {
        id: item.id,
        summary: item.summary || '(Untitled event)',
        description: item.description,
        location: item.location,
        startIso,
        endIso,
        allDay,
        htmlLink: item.htmlLink,
      };
    });
}

export async function createCalendarEvent(
  accessToken: string,
  input: {
    summary: string;
    date: string;
    startTime: string;
    endTime: string;
    description?: string;
    location?: string;
  },
): Promise<CalendarEventItem> {
  const checked = validateCalendarEventInput(input);
  if (!checked.ok || !checked.data) {
    throw new Error(checked.error || 'Invalid event input.');
  }
  const created = await googleApiFetch<{
    id: string;
    summary?: string;
    description?: string;
    location?: string;
    htmlLink?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
  }>(
    accessToken,
    `${CALENDAR_API_BASE}/events`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: checked.data.summary,
        ...(checked.data.description ? { description: checked.data.description } : {}),
        ...(checked.data.location ? { location: checked.data.location } : {}),
        start: { dateTime: checked.data.startDateTime },
        end: { dateTime: checked.data.endDateTime },
      }),
    },
    'Google Calendar',
  );

  return {
    id: created.id,
    summary: created.summary || checked.data.summary,
    description: created.description,
    location: created.location,
    startIso: created.start?.dateTime || checked.data.startDateTime,
    endIso: created.end?.dateTime || checked.data.endDateTime,
    allDay: false,
    htmlLink: created.htmlLink,
  };
}

export async function deleteCalendarEvent(
  accessToken: string,
  eventId: string,
): Promise<void> {
  await googleApiFetch<void>(
    accessToken,
    `${CALENDAR_API_BASE}/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' },
    'Google Calendar',
  );
}

export async function fetchDriveFiles(
  accessToken: string,
  searchQuery = '',
  pageSize = 25,
): Promise<DriveFileItem[]> {
  const escaped = searchQuery.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = escaped
    ? `trashed = false and name contains '${escaped}'`
    : 'trashed = false';
  const qs = new URLSearchParams({
    q,
    pageSize: String(Math.min(50, pageSize)),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
  });
  const data = await googleApiFetch<{
    files?: Array<{
      id?: string;
      name?: string;
      mimeType?: string;
      modifiedTime?: string;
      size?: string;
      webViewLink?: string;
    }>;
  }>(accessToken, `${DRIVE_API_BASE}/files?${qs.toString()}`, {}, 'Google Drive');

  return (data.files ?? [])
    .filter((f): f is Required<Pick<typeof f, 'id' | 'name' | 'mimeType'>> & typeof f =>
      Boolean(f.id && f.name && f.mimeType),
    )
    .map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime,
      sizeBytes: f.size ? Number(f.size) : undefined,
      webViewLink: f.webViewLink,
      isFolder: f.mimeType === 'application/vnd.google-apps.folder',
    }));
}

export async function readDriveFileText(
  accessToken: string,
  file: Pick<DriveFileItem, 'id' | 'mimeType' | 'name'>,
): Promise<string> {
  if (file.mimeType === 'application/vnd.google-apps.document') {
    return googleApiFetch<string>(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`,
      {},
      'Google Drive',
    );
  }
  if (file.mimeType === 'application/vnd.google-apps.spreadsheet') {
    return googleApiFetch<string>(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv`,
      {},
      'Google Drive',
    );
  }
  if (file.mimeType === 'application/vnd.google-apps.presentation') {
    return googleApiFetch<string>(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`,
      {},
      'Google Drive',
    );
  }
  if (
    file.mimeType.startsWith('text/') ||
    file.mimeType === 'application/json' ||
    file.mimeType === 'application/xml'
  ) {
    return googleApiFetch<string>(
      accessToken,
      `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?alt=media`,
      {},
      'Google Drive',
    );
  }
  return `Binary file "${file.name}" (${formatDriveMimeLabel(file.mimeType)}). Open it directly in Google Drive via the link.`;
}

export async function createDriveTextFile(
  accessToken: string,
  input: {
    name: string;
    content: string;
    convertToGoogleDoc?: boolean;
  },
): Promise<DriveFileItem> {
  const cleanName = (input.name ?? '').trim().slice(0, 140);
  if (!cleanName) {
    throw new Error('File name is required.');
  }
  const boundary = `kova_drive_${Date.now()}`;
  const metadata = {
    name: cleanName,
    ...(input.convertToGoogleDoc
      ? { mimeType: 'application/vnd.google-apps.document' }
      : { mimeType: 'text/plain' }),
  };
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    input.content ?? '',
    `--${boundary}--`,
  ].join('\r\n');

  const created = await googleApiFetch<{
    id: string;
    name: string;
    mimeType: string;
    modifiedTime?: string;
    webViewLink?: string;
  }>(
    accessToken,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,webViewLink`,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
    'Google Drive',
  );

  return {
    id: created.id,
    name: created.name,
    mimeType: created.mimeType,
    modifiedTime: created.modifiedTime,
    webViewLink: created.webViewLink,
    isFolder: false,
  };
}

export async function deleteDriveFile(
  accessToken: string,
  fileId: string,
): Promise<void> {
  await googleApiFetch<void>(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`,
    { method: 'DELETE' },
    'Google Drive',
  );
}
