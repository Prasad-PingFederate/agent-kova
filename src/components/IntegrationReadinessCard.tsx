import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { CheckCircle2, Circle, RefreshCw, Sliders } from 'lucide-react';
import { auth, getFirebaseIdToken, getGoogleAccessToken } from '../lib/firebase';

interface IntegrationCheckRow {
  id: string;
  label: string;
  detail: string;
  ready: boolean;
  statusLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface IntegrationReadinessCardProps {
  onOpenModelHub: () => void;
  onOpenGoogleWorkspace?: () => void;
}

interface HealthResponse {
  geminiConfigured?: boolean;
  nvidiaConfigured?: boolean;
  openrouterConfigured?: boolean;
  githubOAuthConfigured?: boolean;
}

interface CloudLlmStatusResponse {
  configuredMap?: Record<string, boolean>;
}

interface OpenRouterStatusResponse {
  configured?: boolean;
}

interface SecretsStatusResponse {
  secrets?: Array<{ envVar: string; configured: boolean }>;
  callerAuthorized?: boolean;
}

export function IntegrationReadinessCard({
  onOpenModelHub,
  onOpenGoogleWorkspace,
}: IntegrationReadinessCardProps) {
  const [rows, setRows] = useState<IntegrationCheckRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [secretsLocked, setSecretsLocked] = useState(false);

  const loadChecks = useCallback(async () => {
    setLoading(true);
    const idToken = await getFirebaseIdToken();
    const headers: Record<string, string> = {};
    if (idToken) headers.Authorization = `Bearer ${idToken}`;

    const [healthRes, cloudRes, openRouterRes, secretsRes] = await Promise.allSettled([
      fetch('/api/health').then((r) => (r.ok ? (r.json() as Promise<HealthResponse>) : {})),
      fetch('/api/cloud-llm/status').then((r) =>
        r.ok ? (r.json() as Promise<CloudLlmStatusResponse>) : {},
      ),
      fetch('/api/openrouter/status').then((r) =>
        r.ok ? (r.json() as Promise<OpenRouterStatusResponse>) : {},
      ),
      fetch('/api/secrets/status', { headers }).then((r) =>
        r.ok ? (r.json() as Promise<SecretsStatusResponse>) : {},
      ),
    ]);

    const health: HealthResponse = healthRes.status === 'fulfilled' ? healthRes.value : {};
    const cloud: CloudLlmStatusResponse = cloudRes.status === 'fulfilled' ? cloudRes.value : {};
    const openRouter: OpenRouterStatusResponse =
      openRouterRes.status === 'fulfilled' ? openRouterRes.value : {};
    const secretsPayload: SecretsStatusResponse =
      secretsRes.status === 'fulfilled' ? secretsRes.value : {};

    const secretMap = new Map<string, boolean>();
    for (const s of secretsPayload.secrets ?? []) {
      secretMap.set(s.envVar, Boolean(s.configured));
    }

    const googleSignedIn = Boolean(auth.currentUser);
    const workspaceTokenReady = Boolean(getGoogleAccessToken());
    const hfReady = Boolean(cloud.configuredMap?.huggingface || secretMap.get('HF_TOKEN'));
    const groqReady = Boolean(cloud.configuredMap?.groq || secretMap.get('GROQ_API_KEY'));
    const githubReady = Boolean(health.githubOAuthConfigured || secretMap.get('GITHUB_TOKEN'));
    const mailReady = Boolean(secretMap.get('BREVO_API_KEY') || secretMap.get('RESEND_API_KEY'));

    setSecretsLocked(secretsPayload.callerAuthorized === false);

    setRows([
      {
        id: 'google-auth',
        label: 'Google Sign-In & Workspace',
        detail: workspaceTokenReady
          ? 'Signed in with Workspace token active'
          : googleSignedIn
            ? 'Signed in (cloud sync active)'
            : 'Not signed in for this session',
        ready: googleSignedIn,
        actionLabel: onOpenGoogleWorkspace ? 'Workspace' : undefined,
        onAction: onOpenGoogleWorkspace,
      },
      {
        id: 'gemini',
        label: 'Gemini Cloud',
        detail: health.geminiConfigured
          ? 'Server key detected'
          : 'Configure GEMINI_API_KEY on server',
        ready: Boolean(health.geminiConfigured),
        actionLabel: 'Model Hub',
        onAction: onOpenModelHub,
      },
      {
        id: 'nvidia',
        label: 'NVIDIA NIM',
        detail:
          health.nvidiaConfigured || cloud.configuredMap?.nvidia
            ? 'Server key detected'
            : 'Optional free-credit cloud provider',
        ready: Boolean(health.nvidiaConfigured || cloud.configuredMap?.nvidia),
        actionLabel: 'Model Hub',
        onAction: onOpenModelHub,
      },
      {
        id: 'openrouter',
        label: 'OpenRouter',
        detail:
          health.openrouterConfigured || openRouter.configured
            ? 'Server key detected'
            : 'Optional multi-model gateway',
        ready: Boolean(health.openrouterConfigured || openRouter.configured),
        actionLabel: 'Model Hub',
        onAction: onOpenModelHub,
      },
      {
        id: 'hf-groq',
        label: 'Hugging Face / Groq',
        detail:
          hfReady || groqReady
            ? [hfReady ? 'Hugging Face' : null, groqReady ? 'Groq' : null]
                .filter(Boolean)
                .join(' & ') + ' ready'
            : 'Optional fast open-weight providers',
        ready: hfReady || groqReady,
        actionLabel: 'Model Hub',
        onAction: onOpenModelHub,
      },
      {
        id: 'github',
        label: 'GitHub OAuth / Token',
        detail: githubReady
          ? 'Ready for repository sync & CI Autopilot'
          : secretsPayload.callerAuthorized === false
            ? 'Sign in to check server secret status'
            : 'Configure in CI Autopilot or server env',
        ready: githubReady,
        statusLabel:
          !githubReady && secretsPayload.callerAuthorized === false ? 'Locked' : undefined,
      },
      {
        id: 'email',
        label: 'Outbound Email (Brevo / Resend)',
        detail: mailReady
          ? 'Mail provider ready for Sales & alerts'
          : secretsPayload.callerAuthorized === false
            ? 'Sign in to check server secret status'
            : 'Optional for Sales Agent outreach',
        ready: mailReady,
        statusLabel:
          !mailReady && secretsPayload.callerAuthorized === false ? 'Locked' : undefined,
      },
    ]);
    setLoading(false);
  }, [onOpenModelHub, onOpenGoogleWorkspace]);

  useEffect(() => {
    void loadChecks();
    const unsub = onAuthStateChanged(auth, () => {
      void loadChecks();
    });
    return () => unsub();
  }, [loadChecks]);

  const readyCount = rows.filter((r) => r.ready).length;

  return (
    <section
      aria-labelledby="integration-readiness-title"
      className="bg-white dark:bg-[#18181B] border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2
            id="integration-readiness-title"
            className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2"
          >
            <Sliders className="w-4 h-4 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <span>Integration Readiness</span>
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Live configuration check across sign-in, model providers, GitHub, and email.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {!loading && (
            <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
              {readyCount} / {rows.length} ready
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadChecks()}
            disabled={loading}
            aria-label="Refresh integration readiness"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 rounded-lg transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>

      {secretsLocked && (
        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-lg px-3 py-2">
          Sign in with your authorized Google account to view protected server secret statuses (GitHub &amp; email).
        </p>
      )}

      <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-hidden">
        {rows.map((row) => (
          <div
            key={row.id}
            className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3.5 py-2.5 bg-white dark:bg-[#18181B]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {row.ready ? (
                <CheckCircle2
                  className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <Circle
                  className="w-4 h-4 text-zinc-300 dark:text-zinc-600 shrink-0"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                  {row.label}
                </div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {row.detail}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0 ml-6 sm:ml-0">
              <span
                className={`text-xs font-medium tabular-nums ${
                  row.ready
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : row.statusLabel === 'Locked'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {row.ready ? 'Ready' : (row.statusLabel ?? 'Not set')}
              </span>
              {row.actionLabel && row.onAction && (
                <button
                  type="button"
                  onClick={row.onAction}
                  className="text-xs font-medium text-[#1D4ED8] dark:text-[#60A5FA] hover:underline whitespace-nowrap cursor-pointer"
                >
                  {row.actionLabel}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
