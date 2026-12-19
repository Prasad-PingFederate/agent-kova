import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { BLUEPRINT_LIMITS, isValidEntityId, slugifySkillName } from './agentEngine';
import {
  formatFirebaseAuthError as formatFirebaseAuthErrorPure,
  type FormattedAuthError,
} from './firebaseAuthErrors';
import type {
  AgentArtifact,
  AgentMessage,
  AgentSession,
  AgentSkill,
  AgentSoul,
  AutomationJob,
  MemoryItem,
} from './types';
import {
  GROWTH_BLUEPRINT_LIMITS,
  sanitizeGrowthProfile,
  type GrowthAutomationProfile,
  type GrowthDailyRunRecord,
} from './growthAutomationEngine';
import {
  CI_BLUEPRINT_LIMITS,
  sanitizeCiRepo,
  type CiMonitoredRepo,
  type CiWorkflowRun,
} from './ciAutopilotEngine';

export const SCOPES = [
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

const app = initializeApp(firebaseConfig);
let dbInstance: Firestore;
try {
  dbInstance = initializeFirestore(
    app,
    { experimentalAutoDetectLongPolling: true },
    firebaseConfig.firestoreDatabaseId,
  );
} catch {
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}
export const db = dbInstance;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  googleProvider.addScope(scope);
}

// Strictly in-memory Google Workspace OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;
let isGoogleSigningIn = false;
const tokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners(token: string | null) {
  for (const listener of tokenListeners) {
    listener(token);
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export async function getFirebaseIdToken(): Promise<string | null> {
  const current = auth.currentUser;
  if (!current) return null;
  try {
    return await current.getIdToken();
  } catch {
    return null;
  }
}

export function clearGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
  notifyTokenListeners(null);
}

export function subscribeGoogleAccessToken(
  listener: (token: string | null) => void,
): () => void {
  tokenListeners.add(listener);
  listener(cachedGoogleAccessToken);
  return () => {
    tokenListeners.delete(listener);
  };
}

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (user) => {
    if (!user && !isGoogleSigningIn) {
      clearGoogleAccessToken();
    }
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export type { FormattedAuthError };

export function formatFirebaseAuthError(
  error: unknown,
  currentHostname?: string,
): FormattedAuthError {
  return formatFirebaseAuthErrorPure(error, FIREBASE_PROJECT_ID, currentHostname);
}

export async function signInWithGoogle(): Promise<{
  credentialResult: UserCredential;
  accessToken: string | null;
}> {
  try {
    isGoogleSigningIn = true;
    const credentialResult = await signInWithPopup(auth, googleProvider);
    const oauthCredential = GoogleAuthProvider.credentialFromResult(credentialResult);
    const accessToken = oauthCredential?.accessToken ?? null;
    cachedGoogleAccessToken = accessToken;
    notifyTokenListeners(accessToken);
    return { credentialResult, accessToken };
  } finally {
    isGoogleSigningIn = false;
  }
}

export async function signOutUser() {
  clearGoogleAccessToken();
  return signOut(auth);
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export interface CloudWorkspaceData {
  soul: AgentSoul | null;
  sessions: AgentSession[];
  messagesBySession: Record<string, AgentMessage[]>;
  memories: MemoryItem[];
  skills: AgentSkill[];
  automations: AutomationJob[];
  artifacts: AgentArtifact[];
}

export async function loadUserCloudWorkspace(uid: string): Promise<CloudWorkspaceData> {
  if (!isValidEntityId(uid)) {
    throw new Error('Invalid user identifier');
  }

  const base = `users/${uid}`;

  try {
    const [settingsSnap, sessionsSnap, memoriesSnap, skillsSnap, automationsSnap, artifactsSnap] =
      await Promise.all([
        getDocs(query(collection(db, `${base}/settings`), where('ownerId', '==', uid), limit(5))),
        getDocs(
          query(
            collection(db, `${base}/sessions`),
            where('ownerId', '==', uid),
            orderBy('updatedAt', 'desc'),
            limit(30),
          ),
        ),
        getDocs(
          query(
            collection(db, `${base}/memories`),
            where('ownerId', '==', uid),
            orderBy('updatedAt', 'desc'),
            limit(80),
          ),
        ),
        getDocs(
          query(
            collection(db, `${base}/skills`),
            where('ownerId', '==', uid),
            orderBy('updatedAt', 'desc'),
            limit(50),
          ),
        ),
        getDocs(
          query(
            collection(db, `${base}/automations`),
            where('ownerId', '==', uid),
            orderBy('updatedAt', 'desc'),
            limit(30),
          ),
        ),
        getDocs(
          query(
            collection(db, `${base}/artifacts`),
            where('ownerId', '==', uid),
            orderBy('updatedAt', 'desc'),
            limit(40),
          ),
        ),
      ]);

    const soulDoc = settingsSnap.docs.find((d) => d.id === 'soul') ?? settingsSnap.docs[0];
    const soul: AgentSoul | null = soulDoc
      ? {
          id: soulDoc.id,
          agentName: String(soulDoc.data().agentName ?? 'Kova'),
          roleTitle: String(soulDoc.data().roleTitle ?? ''),
          soulMarkdown: String(soulDoc.data().soulMarkdown ?? ''),
          autonomyMode: soulDoc.data().autonomyMode ?? 'balanced',
          defaultThinkingLevel: soulDoc.data().defaultThinkingLevel ?? 'HIGH',
          enableWebSearch: Boolean(soulDoc.data().enableWebSearch),
          autoSaveMemories: Boolean(soulDoc.data().autoSaveMemories),
          createdAt: timestampToIso(soulDoc.data().createdAt),
          updatedAt: timestampToIso(soulDoc.data().updatedAt),
        }
      : null;

    const sessions: AgentSession[] = sessionsSnap.docs.map((d) => ({
      id: d.id,
      title: String(d.data().title ?? 'Untitled session'),
      summary: String(d.data().summary ?? ''),
      channel: d.data().channel ?? 'web',
      status: d.data().status ?? 'active',
      messageCount: Number(d.data().messageCount ?? 0),
      createdAt: timestampToIso(d.data().createdAt),
      updatedAt: timestampToIso(d.data().updatedAt),
    }));

    const messagesBySession: Record<string, AgentMessage[]> = {};
    for (const session of sessions.slice(0, 8)) {
      const msgPath = `${base}/sessions/${session.id}/messages`;
      try {
        const msgSnap = await getDocs(
          query(
            collection(db, msgPath),
            where('ownerId', '==', uid),
            orderBy('createdAt', 'asc'),
            limit(60),
          ),
        );
        messagesBySession[session.id] = msgSnap.docs.map((m) => {
          const data = m.data();
          const toolSummaries = Array.isArray(data.toolSummaries) ? data.toolSummaries : [];
          const citationLinks = Array.isArray(data.citationLinks) ? data.citationLinks : [];
          return {
            id: m.id,
            sessionId: session.id,
            role: data.role === 'assistant' ? 'assistant' : 'user',
            content: String(data.content ?? ''),
            thinkingLevel: data.thinkingLevel,
            modelUsed: data.modelUsed,
            artifactId: data.artifactId,
            toolTraces: toolSummaries.map((summary: string, idx: number) => ({
              id: `${m.id}_t_${idx}`,
              toolName: 'tool',
              label: summary,
              inputSummary: '',
              outputSummary: summary,
              status: 'completed' as const,
              durationMs: 0,
            })),
            citations: citationLinks.map((uri: string) => ({
              title: uri.replace(/^https?:\/\//, '').slice(0, 60),
              uri,
            })),
            createdAt: timestampToIso(data.createdAt),
          };
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, msgPath);
      }
    }

    const memories: MemoryItem[] = memoriesSnap.docs.map((d) => ({
      id: d.id,
      title: String(d.data().title ?? ''),
      content: String(d.data().content ?? ''),
      category: d.data().category ?? 'fact',
      source: d.data().source ?? 'user',
      tags: Array.isArray(d.data().tags) ? d.data().tags : [],
      useCount: Number(d.data().useCount ?? 0),
      createdAt: timestampToIso(d.data().createdAt),
      updatedAt: timestampToIso(d.data().updatedAt),
    }));

    const skills: AgentSkill[] = skillsSnap.docs.map((d) => ({
      id: d.id,
      name: String(d.data().name ?? ''),
      slug: String(d.data().slug ?? 'custom-skill'),
      description: String(d.data().description ?? ''),
      instructions: String(d.data().instructions ?? ''),
      category: d.data().category ?? 'custom',
      enabled: Boolean(d.data().enabled),
      triggers: Array.isArray(d.data().triggers) ? d.data().triggers : [],
      createdAt: timestampToIso(d.data().createdAt),
      updatedAt: timestampToIso(d.data().updatedAt),
    }));

    const automations: AutomationJob[] = automationsSnap.docs.map((d) => ({
      id: d.id,
      name: String(d.data().name ?? ''),
      prompt: String(d.data().prompt ?? ''),
      cadence: d.data().cadence ?? 'daily',
      scheduleLabel: String(d.data().scheduleLabel ?? ''),
      status: d.data().status ?? 'active',
      lastRunSummary: String(d.data().lastRunSummary ?? ''),
      runCount: Number(d.data().runCount ?? 0),
      createdAt: timestampToIso(d.data().createdAt),
      updatedAt: timestampToIso(d.data().updatedAt),
    }));

    const artifacts: AgentArtifact[] = artifactsSnap.docs.map((d) => ({
      id: d.id,
      sessionId: String(d.data().sessionId ?? ''),
      title: String(d.data().title ?? ''),
      kind: d.data().kind ?? 'markdown',
      language: String(d.data().language ?? 'markdown'),
      content: String(d.data().content ?? ''),
      createdAt: timestampToIso(d.data().createdAt),
      updatedAt: timestampToIso(d.data().updatedAt),
    }));

    return { soul, sessions, messagesBySession, memories, skills, automations, artifacts };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, base);
  }
}

export async function saveSoulToCloud(uid: string, soul: AgentSoul, isUpdate: boolean) {
  const path = `users/${uid}/settings/soul`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        agentName: soul.agentName.slice(0, BLUEPRINT_LIMITS.SOUL_NAME_MAX),
        roleTitle: soul.roleTitle.slice(0, BLUEPRINT_LIMITS.SOUL_ROLE_MAX),
        soulMarkdown: soul.soulMarkdown.slice(0, BLUEPRINT_LIMITS.SOUL_MD_MAX),
        autonomyMode: soul.autonomyMode,
        defaultThinkingLevel: soul.defaultThinkingLevel,
        enableWebSearch: soul.enableWebSearch,
        autoSaveMemories: soul.autoSaveMemories,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        agentName: soul.agentName.slice(0, BLUEPRINT_LIMITS.SOUL_NAME_MAX),
        roleTitle: soul.roleTitle.slice(0, BLUEPRINT_LIMITS.SOUL_ROLE_MAX),
        soulMarkdown: soul.soulMarkdown.slice(0, BLUEPRINT_LIMITS.SOUL_MD_MAX),
        autonomyMode: soul.autonomyMode,
        defaultThinkingLevel: soul.defaultThinkingLevel,
        enableWebSearch: soul.enableWebSearch,
        autoSaveMemories: soul.autoSaveMemories,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveMemoryToCloud(uid: string, memory: MemoryItem, isUpdate: boolean) {
  const path = `users/${uid}/memories/${memory.id}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        title: memory.title.slice(0, BLUEPRINT_LIMITS.MEMORY_TITLE_MAX),
        content: memory.content.slice(0, BLUEPRINT_LIMITS.MEMORY_CONTENT_MAX),
        category: memory.category,
        tags: memory.tags.slice(0, BLUEPRINT_LIMITS.MEMORY_TAGS_MAX),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        title: memory.title.slice(0, BLUEPRINT_LIMITS.MEMORY_TITLE_MAX),
        content: memory.content.slice(0, BLUEPRINT_LIMITS.MEMORY_CONTENT_MAX),
        category: memory.category,
        source: memory.source,
        tags: memory.tags.slice(0, BLUEPRINT_LIMITS.MEMORY_TAGS_MAX),
        useCount: memory.useCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteMemoryFromCloud(uid: string, memoryId: string) {
  const path = `users/${uid}/memories/${memoryId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveSkillToCloud(uid: string, skill: AgentSkill, isUpdate: boolean) {
  const path = `users/${uid}/skills/${skill.id}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        name: skill.name.slice(0, BLUEPRINT_LIMITS.SKILL_NAME_MAX),
        slug: slugifySkillName(skill.slug || skill.name),
        description: skill.description.slice(0, BLUEPRINT_LIMITS.SKILL_DESC_MAX),
        instructions: skill.instructions.slice(0, BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX),
        category: skill.category,
        enabled: skill.enabled,
        triggers: skill.triggers.slice(0, BLUEPRINT_LIMITS.SKILL_TRIGGERS_MAX),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        name: skill.name.slice(0, BLUEPRINT_LIMITS.SKILL_NAME_MAX),
        slug: slugifySkillName(skill.slug || skill.name),
        description: skill.description.slice(0, BLUEPRINT_LIMITS.SKILL_DESC_MAX),
        instructions: skill.instructions.slice(0, BLUEPRINT_LIMITS.SKILL_INSTRUCTIONS_MAX),
        category: skill.category,
        enabled: skill.enabled,
        triggers: skill.triggers.slice(0, BLUEPRINT_LIMITS.SKILL_TRIGGERS_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteSkillFromCloud(uid: string, skillId: string) {
  const path = `users/${uid}/skills/${skillId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveAutomationToCloud(uid: string, job: AutomationJob, isUpdate: boolean) {
  const path = `users/${uid}/automations/${job.id}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        name: job.name.slice(0, BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX),
        prompt: job.prompt.slice(0, BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX),
        cadence: job.cadence,
        scheduleLabel: job.scheduleLabel.slice(0, BLUEPRINT_LIMITS.AUTOMATION_SCHEDULE_MAX),
        status: job.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        name: job.name.slice(0, BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX),
        prompt: job.prompt.slice(0, BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX),
        cadence: job.cadence,
        scheduleLabel: job.scheduleLabel.slice(0, BLUEPRINT_LIMITS.AUTOMATION_SCHEDULE_MAX),
        status: job.status,
        lastRunSummary: job.lastRunSummary.slice(0, BLUEPRINT_LIMITS.AUTOMATION_SUMMARY_MAX),
        runCount: job.runCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function recordAutomationRunToCloud(
  uid: string,
  jobId: string,
  lastRunSummary: string,
  runCount: number,
) {
  const path = `users/${uid}/automations/${jobId}`;
  try {
    await updateDoc(doc(db, path), {
      lastRunSummary: lastRunSummary.slice(0, BLUEPRINT_LIMITS.AUTOMATION_SUMMARY_MAX),
      runCount,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteAutomationFromCloud(uid: string, jobId: string) {
  const path = `users/${uid}/automations/${jobId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveSessionToCloud(uid: string, session: AgentSession, isUpdate: boolean) {
  const path = `users/${uid}/sessions/${session.id}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        title: session.title.slice(0, BLUEPRINT_LIMITS.SESSION_TITLE_MAX),
        summary: session.summary.slice(0, BLUEPRINT_LIMITS.SESSION_SUMMARY_MAX),
        messageCount: session.messageCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        title: session.title.slice(0, BLUEPRINT_LIMITS.SESSION_TITLE_MAX),
        summary: session.summary.slice(0, BLUEPRINT_LIMITS.SESSION_SUMMARY_MAX),
        channel: session.channel,
        status: 'active',
        messageCount: session.messageCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveMessageToCloud(uid: string, message: AgentMessage) {
  const path = `users/${uid}/sessions/${message.sessionId}/messages/${message.id}`;
  try {
    const payload: Record<string, unknown> = {
      ownerId: uid,
      sessionId: message.sessionId,
      role: message.role,
      content: message.content.slice(0, BLUEPRINT_LIMITS.MESSAGE_CONTENT_MAX),
      createdAt: serverTimestamp(),
    };
    if (message.thinkingLevel) payload.thinkingLevel = message.thinkingLevel;
    if (message.modelUsed) payload.modelUsed = message.modelUsed.slice(0, 80);
    if (message.toolTraces && message.toolTraces.length > 0) {
      payload.toolSummaries = message.toolTraces.slice(0, 15).map((t) => t.label.slice(0, 240));
    }
    if (message.citations && message.citations.length > 0) {
      payload.citationLinks = message.citations.slice(0, 15).map((c) => c.uri.slice(0, 320));
    }
    if (message.artifactId) payload.artifactId = message.artifactId.slice(0, 128);
    await setDoc(doc(db, path), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveArtifactToCloud(uid: string, artifact: AgentArtifact, isUpdate: boolean) {
  const path = `users/${uid}/artifacts/${artifact.id}`;
  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), {
        title: artifact.title.slice(0, BLUEPRINT_LIMITS.ARTIFACT_TITLE_MAX),
        kind: artifact.kind,
        language: artifact.language.slice(0, BLUEPRINT_LIMITS.ARTIFACT_LANG_MAX),
        content: artifact.content.slice(0, BLUEPRINT_LIMITS.ARTIFACT_CONTENT_MAX),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        sessionId: artifact.sessionId,
        title: artifact.title.slice(0, BLUEPRINT_LIMITS.ARTIFACT_TITLE_MAX),
        kind: artifact.kind,
        language: artifact.language.slice(0, BLUEPRINT_LIMITS.ARTIFACT_LANG_MAX),
        content: artifact.content.slice(0, BLUEPRINT_LIMITS.ARTIFACT_CONTENT_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

// ---------------------------------------------------------------------------
// Multi-User Daily Growth Automation Cloud Sync (users/{uid}/growthProfiles & growthRuns)
// ---------------------------------------------------------------------------

export async function loadUserGrowthData(
  uid: string,
  userEmail = '',
): Promise<{
  profile: GrowthAutomationProfile | null;
  profileExistsInCloud: boolean;
  runs: GrowthDailyRunRecord[];
}> {
  const profilePath = `users/${uid}/growthProfiles/default`;
  const runsPath = `users/${uid}/growthRuns`;
  let profile: GrowthAutomationProfile | null = null;
  let profileExistsInCloud = false;
  let runs: GrowthDailyRunRecord[] = [];

  try {
    const snap = await getDocFromServer(doc(db, profilePath));
    if (snap.exists()) {
      const data = snap.data();
      profileExistsInCloud = true;
      profile = sanitizeGrowthProfile(
        {
          id: snap.id,
          brandName: typeof data.brandName === 'string' ? data.brandName : undefined,
          siteUrl: typeof data.siteUrl === 'string' ? data.siteUrl : undefined,
          niche: typeof data.niche === 'string' ? data.niche : undefined,
          category: typeof data.category === 'string' ? (data.category as GrowthAutomationProfile['category']) : undefined,
          currency: typeof data.currency === 'string' ? (data.currency as GrowthAutomationProfile['currency']) : undefined,
          maxPrice: typeof data.maxPrice === 'number' ? data.maxPrice : undefined,
          affiliateTag: typeof data.affiliateTag === 'string' ? data.affiliateTag : undefined,
          whatsappGroupUrl: typeof data.whatsappGroupUrl === 'string' ? data.whatsappGroupUrl : undefined,
          telegramChannelUrl: typeof data.telegramChannelUrl === 'string' ? data.telegramChannelUrl : undefined,
          instagramHandle: typeof data.instagramHandle === 'string' ? data.instagramHandle : undefined,
          webhookUrl: typeof data.webhookUrl === 'string' ? data.webhookUrl : undefined,
          mailDeliveryMode:
            typeof data.mailDeliveryMode === 'string'
              ? (data.mailDeliveryMode as GrowthAutomationProfile['mailDeliveryMode'])
              : undefined,
          dailyDigestEmail: typeof data.dailyDigestEmail === 'string' ? data.dailyDigestEmail : undefined,
          sendDailyEmailDigest: typeof data.sendDailyEmailDigest === 'boolean' ? data.sendDailyEmailDigest : undefined,
          dailyAutomationEnabled:
            typeof data.dailyAutomationEnabled === 'boolean' ? data.dailyAutomationEnabled : undefined,
          scheduleHourUtc: typeof data.scheduleHourUtc === 'number' ? data.scheduleHourUtc : undefined,
          lastRunDateKey: typeof data.lastRunDateKey === 'string' ? data.lastRunDateKey : undefined,
          totalRuns: typeof data.totalRuns === 'number' ? data.totalRuns : undefined,
          updatedAt:
            data.updatedAt instanceof Timestamp
              ? data.updatedAt.toDate().toISOString()
              : new Date().toISOString(),
        },
        userEmail,
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath);
  }

  try {
    const q = query(
      collection(db, runsPath),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(25),
    );
    const snap = await getDocs(q);
    runs = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        dateKey: typeof data.dateKey === 'string' ? data.dateKey : '',
        trigger: (data.trigger as GrowthDailyRunRecord['trigger']) ?? 'manual',
        status: (data.status as GrowthDailyRunRecord['status']) ?? 'completed',
        siteUrl: typeof data.siteUrl === 'string' ? data.siteUrl : '',
        niche: typeof data.niche === 'string' ? data.niche : '',
        criticalIssuesCount: typeof data.criticalIssuesCount === 'number' ? data.criticalIssuesCount : 0,
        dealsDiscoveredCount: typeof data.dealsDiscoveredCount === 'number' ? data.dealsDiscoveredCount : 0,
        emailDigestStatus: (data.emailDigestStatus as GrowthDailyRunRecord['emailDigestStatus']) ?? 'skipped',
        webhookStatus: (data.webhookStatus as GrowthDailyRunRecord['webhookStatus']) ?? 'skipped',
        summary: typeof data.summary === 'string' ? data.summary : '',
        createdAt:
          data.createdAt instanceof Timestamp
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString(),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, runsPath);
  }

  return { profile, profileExistsInCloud, runs };
}

export async function saveGrowthProfileToCloud(
  uid: string,
  profile: GrowthAutomationProfile,
  isUpdate: boolean,
): Promise<void> {
  const path = `users/${uid}/growthProfiles/default`;
  const clean = sanitizeGrowthProfile(profile, profile.dailyDigestEmail);
  const mutableFields = {
    brandName: clean.brandName.slice(0, GROWTH_BLUEPRINT_LIMITS.BRAND_NAME_MAX),
    siteUrl: clean.siteUrl.slice(0, GROWTH_BLUEPRINT_LIMITS.SITE_URL_MAX),
    niche: clean.niche.slice(0, GROWTH_BLUEPRINT_LIMITS.NICHE_MAX),
    category: clean.category,
    currency: clean.currency,
    maxPrice: clean.maxPrice,
    affiliateTag: clean.affiliateTag.slice(0, GROWTH_BLUEPRINT_LIMITS.AFFILIATE_TAG_MAX),
    whatsappGroupUrl: clean.whatsappGroupUrl.slice(0, GROWTH_BLUEPRINT_LIMITS.SOCIAL_URL_MAX),
    telegramChannelUrl: clean.telegramChannelUrl.slice(0, GROWTH_BLUEPRINT_LIMITS.SOCIAL_URL_MAX),
    instagramHandle: clean.instagramHandle.slice(0, GROWTH_BLUEPRINT_LIMITS.HANDLE_MAX),
    webhookUrl: clean.webhookUrl.slice(0, GROWTH_BLUEPRINT_LIMITS.WEBHOOK_URL_MAX),
    mailDeliveryMode: clean.mailDeliveryMode,
    dailyDigestEmail: clean.dailyDigestEmail.slice(0, GROWTH_BLUEPRINT_LIMITS.EMAIL_MAX),
    sendDailyEmailDigest: clean.sendDailyEmailDigest,
    dailyAutomationEnabled: clean.dailyAutomationEnabled,
    scheduleHourUtc: clean.scheduleHourUtc,
    lastRunDateKey: clean.lastRunDateKey.slice(0, GROWTH_BLUEPRINT_LIMITS.DATE_KEY_MAX),
    totalRuns: clean.totalRuns,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), mutableFields);
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveGrowthDailyRunToCloud(
  uid: string,
  run: GrowthDailyRunRecord,
): Promise<void> {
  const safeId = isValidEntityId(run.id) ? run.id : `run_${Date.now().toString(36)}`;
  const path = `users/${uid}/growthRuns/${safeId}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      dateKey: /^\d{4}-\d{2}-\d{2}$/.test(run.dateKey)
        ? run.dateKey
        : new Date().toISOString().slice(0, 10),
      trigger: run.trigger,
      status: run.status,
      siteUrl: (run.siteUrl || 'https://agentkova.com').slice(0, GROWTH_BLUEPRINT_LIMITS.SITE_URL_MAX),
      niche: (run.niche || 'General niche').slice(0, GROWTH_BLUEPRINT_LIMITS.NICHE_MAX),
      criticalIssuesCount: Math.max(0, Math.min(100, Math.round(run.criticalIssuesCount))),
      dealsDiscoveredCount: Math.max(0, Math.min(50, Math.round(run.dealsDiscoveredCount))),
      emailDigestStatus: run.emailDigestStatus,
      webhookStatus: run.webhookStatus,
      summary: (run.summary || 'Daily growth run completed.').slice(0, GROWTH_BLUEPRINT_LIMITS.RUN_SUMMARY_MAX),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteGrowthDailyRunFromCloud(uid: string, runId: string): Promise<void> {
  const path = `users/${uid}/growthRuns/${runId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// CI Autopilot Cloud Sync (users/{uid}/ciRepos & users/{uid}/ciRuns)
// ---------------------------------------------------------------------------

export async function loadUserCiAutopilotData(
  uid: string,
  userEmail = '',
): Promise<{
  repo: CiMonitoredRepo | null;
  repoExistsInCloud: boolean;
}> {
  const repoPath = `users/${uid}/ciRepos/default`;
  try {
    const snap = await getDocFromServer(doc(db, repoPath));
    if (!snap.exists()) {
      return { repo: null, repoExistsInCloud: false };
    }
    const data = snap.data();
    const repo = sanitizeCiRepo(
      {
        id: snap.id,
        repoSlug: typeof data.repoSlug === 'string' ? data.repoSlug : undefined,
        displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
        defaultBranch: typeof data.defaultBranch === 'string' ? data.defaultBranch : undefined,
        workflowFile: typeof data.workflowFile === 'string' ? data.workflowFile : undefined,
        workflowName: typeof data.workflowName === 'string' ? data.workflowName : undefined,
        scheduleLabel: typeof data.scheduleLabel === 'string' ? data.scheduleLabel : undefined,
        engine: typeof data.engine === 'string' ? (data.engine as CiMonitoredRepo['engine']) : undefined,
        modelName: typeof data.modelName === 'string' ? data.modelName : undefined,
        deliveryMode:
          typeof data.deliveryMode === 'string'
            ? (data.deliveryMode as CiMonitoredRepo['deliveryMode'])
            : undefined,
        maxFlakyRetries: typeof data.maxFlakyRetries === 'number' ? data.maxFlakyRetries : undefined,
        maxAutoFixAttempts:
          typeof data.maxAutoFixAttempts === 'number' ? data.maxAutoFixAttempts : undefined,
        autoHealEnabled: typeof data.autoHealEnabled === 'boolean' ? data.autoHealEnabled : undefined,
        notifyEmail: typeof data.notifyEmail === 'string' ? data.notifyEmail : undefined,
        slackWebhookUrl: typeof data.slackWebhookUrl === 'string' ? data.slackWebhookUrl : undefined,
        updatedAt: timestampToIso(data.updatedAt),
      },
      userEmail,
    );
    return { repo, repoExistsInCloud: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, repoPath);
  }
}

export async function saveCiRepoToCloud(
  uid: string,
  repo: CiMonitoredRepo,
  isUpdate: boolean,
): Promise<void> {
  const path = `users/${uid}/ciRepos/default`;
  const clean = sanitizeCiRepo(repo, repo.notifyEmail);
  const mutableFields = {
    repoSlug: clean.repoSlug.slice(0, CI_BLUEPRINT_LIMITS.REPO_SLUG_MAX),
    displayName: clean.displayName.slice(0, CI_BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
    defaultBranch: clean.defaultBranch.slice(0, CI_BLUEPRINT_LIMITS.BRANCH_MAX),
    workflowFile: clean.workflowFile.slice(0, CI_BLUEPRINT_LIMITS.WORKFLOW_FILE_MAX),
    workflowName: clean.workflowName.slice(0, CI_BLUEPRINT_LIMITS.WORKFLOW_NAME_MAX),
    scheduleLabel: clean.scheduleLabel.slice(0, CI_BLUEPRINT_LIMITS.SCHEDULE_LABEL_MAX),
    engine: clean.engine,
    modelName: clean.modelName.slice(0, CI_BLUEPRINT_LIMITS.MODEL_NAME_MAX),
    deliveryMode: clean.deliveryMode,
    maxFlakyRetries: clean.maxFlakyRetries,
    maxAutoFixAttempts: clean.maxAutoFixAttempts,
    autoHealEnabled: clean.autoHealEnabled,
    notifyEmail: clean.notifyEmail.slice(0, CI_BLUEPRINT_LIMITS.EMAIL_MAX),
    slackWebhookUrl: clean.slackWebhookUrl.slice(0, CI_BLUEPRINT_LIMITS.WEBHOOK_URL_MAX),
    updatedAt: serverTimestamp(),
  };

  try {
    if (isUpdate) {
      await updateDoc(doc(db, path), mutableFields);
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveCiRunSummaryToCloud(uid: string, run: CiWorkflowRun): Promise<void> {
  const safeId = isValidEntityId(run.id) ? run.id : `cirun_${Date.now().toString(36)}`;
  const path = `users/${uid}/ciRuns/${safeId}`;
  try {
    await setDoc(doc(db, path), {
      ownerId: uid,
      repoSlug: run.repoSlug.slice(0, CI_BLUEPRINT_LIMITS.REPO_SLUG_MAX),
      runNumber: Math.max(0, Math.round(run.runNumber)),
      workflowName: (run.workflowName || 'GitHub Actions').slice(0, CI_BLUEPRINT_LIMITS.WORKFLOW_NAME_MAX),
      branch: (run.branch || 'main').slice(0, CI_BLUEPRINT_LIMITS.BRANCH_MAX),
      commitSha: (run.commitSha || 'unknown').slice(0, CI_BLUEPRINT_LIMITS.COMMIT_SHA_MAX),
      status: run.status,
      durationSec: Math.max(0, Math.min(86400, Math.round(run.durationSec))),
      failureCount: Math.max(0, Math.min(500, run.failures.length)),
      engineUsed: (run.fixAttempt?.engine || '').slice(0, 40),
      prUrl: (run.fixAttempt?.prUrl || '').slice(0, CI_BLUEPRINT_LIMITS.PR_URL_MAX),
      summary: (run.fixAttempt?.rootCauseSummary || run.commitMessage || 'Tracked workflow run').slice(
        0,
        CI_BLUEPRINT_LIMITS.SUMMARY_MAX,
      ),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export interface CloudMcpServer {
  id: string;
  name: string;
  url: string;
  updatedAt?: string;
}

function toSafeMcpDocId(name: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned && isValidEntityId(cleaned) ? cleaned : `mcp_${Date.now().toString(36)}`;
}

export async function loadMcpServersFromCloud(uid: string): Promise<CloudMcpServer[]> {
  const colPath = `users/${uid}/mcpServers`;
  try {
    const q = query(
      collection(db, colPath),
      where('ownerId', '==', uid),
      limit(20),
    );
    const snap = await getDocs(q);
    const rows: CloudMcpServer[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.name === 'string' && typeof data.url === 'string') {
        rows.push({
          id: d.id,
          name: data.name,
          url: data.url,
          updatedAt: timestampToIso(data.updatedAt),
        });
      }
    }
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveMcpServerToCloud(
  uid: string,
  server: { name: string; url: string },
): Promise<CloudMcpServer> {
  const docId = toSafeMcpDocId(server.name);
  const path = `users/${uid}/mcpServers/${docId}`;
  const cleanName = server.name.trim().slice(0, 64);
  const cleanUrl = server.url.trim().slice(0, 320);
  try {
    const existingSnap = await getDocFromServer(doc(db, path)).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      await updateDoc(doc(db, path), {
        name: cleanName,
        url: cleanUrl,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        ownerId: uid,
        name: cleanName,
        url: cleanUrl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return { id: docId, name: cleanName, url: cleanUrl };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteMcpServerFromCloud(uid: string, name: string): Promise<void> {
  const docId = toSafeMcpDocId(name);
  const path = `users/${uid}/mcpServers/${docId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

