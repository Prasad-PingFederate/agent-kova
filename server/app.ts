import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import { ThinkingLevel } from '@google/genai';
import {
  extractUsageMetadata,
  getGeminiClient,
  PRIMARY_FREE_MODEL,
  runKovaAgent,
} from './agentRunner.ts';
import {
  assertWithinBudget,
  getBudgetState,
  recordGeminiUsage,
  resetBudgetUsage,
  updateBudgetSettings,
} from './budgetGuard.ts';
import { runCodeAgent } from './codeAgentRunner.ts';
import { verifyProjectInSandbox } from './codeSandbox.ts';
import {
  DEFAULT_OPENROUTER_MODEL,
  fetchOpenRouterKeyCredits,
  fetchOpenRouterModelsCatalog,
  invokeOpenRouterChat,
  isOpenRouterConfigured,
} from './openRouterService.ts';
import {
  buildDisconnectGitHubCookie,
  buildGitHubOAuthStart,
  completeGitHubOAuthCallback,
  createPatSessionCookie,
  getGitHubAuthStatus,
  importGitHubRepository,
  listAccessibleGitHubRepos,
  listGitHubRepoBranches,
  pushProjectToGitHubWithToken,
  resolveGitHubTokenForRequest,
} from './githubService.ts';
import {
  evaluateAutomationGate,
  evaluateCustomDecision,
  routeMissionDecision,
} from './decisionEngine.ts';
import { runHarnessLoop } from './harnessRunner.ts';
import { createHarnessRouter } from './routers/harnessRouter.ts';
import { createOpenAiCompatRouter } from './routers/openaiCompatRouter.ts';
import {
  buildOpenApiSpec,
  renderLlmsFullTxt,
  renderLlmsTxt,
} from './publicDiscovery.ts';
import { generateMiniApp } from './miniGenerator.ts';
import { runSalesAgentAction } from './salesRunner.ts';
import {
  checkSalesOutboundAccess,
  enforceSalesOutboundAccess,
  verifyFirebaseIdToken,
} from './salesAccessGuard.ts';
import {
  checkCustomDomainMailDns,
  getSalesMailStatus,
  sendSalesServerEmail,
  syncSalesImapReplies,
  testSalesMailConnection,
  type CustomMailTransportOverride,
} from './salesMailer.ts';
import {
  getAutonomousLoopStatus,
  recordBrevoInboundMessages,
  runAutonomousSalesCycle,
} from './autonomousSalesRunner.ts';
import {
  buildEnvAutopilotConfig,
  getAutopilotCronStatus,
  runDailySellerAutopilotBatch,
} from './salesAutopilotRunner.ts';
import {
  getGrowthAutomationServerStatus,
  registerUserGrowthProfileForCron,
  runDailyGrowthCycleForProfile,
  runMultiUserGrowthCronBatch,
} from './growthAutomationRunner.ts';
import {
  sanitizeGrowthProfile,
  type GrowthAutomationProfile,
  type GrowthRunTrigger,
} from '../src/lib/growthAutomationEngine.ts';
import {
  dispatchCiStatusNotification,
  getBufferedCiRuns,
  getCiAutopilotServerStatus,
  handleInboundCiWebhook,
  rerunFailedGitHubJobs,
  runCiSelfHealing,
  syncGitHubWorkflowRuns,
  testGitHubRepository,
  triggerGitHubWorkflow,
  verifyCiWebhookSignature,
} from './ciAutopilotRunner.ts';
import type {
  CiDeliveryMode,
  CiMilestone,
  CiRepairEngine,
  CiWorkflowRun,
} from '../src/lib/ciAutopilotEngine.ts';
import { runCompleteSellerResearch } from './salesResearchRunner.ts';
import { extractBearerToken } from '../src/lib/salesAccessPolicy.ts';
import {
  analyzeSalesCallTranscript,
  createShareableCallRoom,
  generateLiveCallCoachAdvice,
  getPublicCallRoom,
  getVoiceGatewayStatus,
  listLiveVoicePresets,
  placeLowCostPstnSalesCall,
  resolveShareableCallRoomRecord,
  runServerlessVoiceTurn,
} from './salesVoiceGateway.ts';
import { analyzeDeviceFrame } from './visionAnalyzer.ts';
import { assertDnsPublicWebsiteUrl, extractPublicWebpage } from './webReader.ts';
import {
  generatePodcastDialogueTts,
  generateSpeechTts,
  generateSvgArtwork,
  transcribeUploadedAudio,
} from './creativeStudio.ts';
import {
  executeExternalApiProxy,
  getGeminiOrGoogleApiKey,
  getServerSecretsStatus,
  invokeExternalCloudLlm,
} from './secretsProxy.ts';
import {
  getCloudOpenStatusPayload,
  handleCloudOpenChatOrStreamRoute,
  handleCloudOpenModelsRoute,
} from './cloudOpenLlm.ts';
import {
  appendRunEvent,
  createManagedRun,
  getManagedRun,
  getReplayEventsAfter,
  subscribeToRun,
} from './runManager.ts';
import {
  isPublicSeoPageSlug,
  renderPublicSeoPage,
  renderRobotsTxt,
  renderSitemapXml,
} from './publicPages.ts';
import { sanitizeApprovalPolicy } from '../src/lib/approvalPolicyStore.ts';
import { formatAgentApiError, generateEntityId } from '../src/lib/agentEngine.ts';
import { auditProjectDefects } from '../src/lib/codeAnalyzer.ts';
import { validatePublicWebsiteUrl } from '../src/lib/salesEngine.ts';
import {
  analyzeLiveSiteConversionHtml,
  buildTrackedAmazonUrl,
  computeDiscountPct,
  type ImpulseCategory,
  type ImpulseDealItem,
} from '../src/lib/bharatBazaroEngine.ts';
import {
  buildCompactRepoMap,
  buildDeterministicCompactionSummary,
  estimateTextTokens,
} from '../src/lib/contextCompactor.ts';
import {
  DEFAULT_ATTACHMENT_ONLY_PROMPT,
  sanitizeChatAttachments,
} from '../src/lib/chatAttachments.ts';
import {
  applySecurityHeadersMiddleware,
  createRateLimitMiddleware,
  getCryptographicSecurityPosture,
  recordSecurityAuditEvent,
  verifyCapabilityToken,
} from './cryptoSecurity.ts';
import { KNOWN_SECRET_PROVIDERS } from '../src/lib/secretsCatalog.ts';
import {
  executeWorkflowGraph,
  parseWorkflowDsl,
  type KnowledgeDataset,
  type WorkflowDefinition,
} from '../src/lib/workflowEngine.ts';
import { convertHtmlToCleanMarkdown } from '../src/lib/salesOsEngine.ts';
import type { AgentLiveEvent } from '../src/lib/liveActivity.ts';
import type {
  AgentRunRequest,
  CodeAgentMode,
  CodeAgentRequest,
  DecisionEvaluationRequest,
  ExecutionMode,
  MonitorAnalyzeRequest,
  SessionSearchIndexItem,
  VirtualProjectFile,
  WebSearchMode,
} from '../src/lib/types.ts';

function beginNdjsonStream(_req: express.Request, res: express.Response) {
  let closed = false;
  res.on('close', () => {
    if (!res.writableFinished && !res.writableEnded) {
      closed = true;
    }
  });
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return {
    emit: (evt: AgentLiveEvent) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(`${JSON.stringify(evt)}\n`);
      } catch {
        closed = true;
      }
    },
    end: () => {
      if (!res.writableEnded) {
        res.end();
      }
    },
  };
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(applySecurityHeadersMiddleware);
  app.use(
    express.json({
      limit: '18mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

  const generalApiLimiter = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: 180,
    bucketLabel: 'api_general',
  });
  const sensitiveOpsLimiter = createRateLimitMiddleware({
    windowMs: 60_000,
    maxRequests: 40,
    bucketLabel: 'sensitive_ops',
  });

  app.use('/api', generalApiLimiter);
  app.use(
    [
      '/api/integrations/proxy',
      '/api/integrations/llm',
      '/api/sales/mail/send',
      '/api/sales/mail/sync-replies',
      '/api/sales/voice/pstn-dial',
      '/api/code/verify',
      '/api/github/auth/pat',
      '/api/github/import',
      '/api/github/push',
      '/api/ci-autopilot/trigger',
      '/api/ci-autopilot/heal',
      '/api/ci-autopilot/notify',
      '/api/mcp/servers',
      '/api/evals/run',
      '/api/creative/tts',
      '/api/creative/podcast',
      '/api/creative/svg',
      '/api/creative/transcribe',
      '/api/decision/evaluate',
      '/api/cloud-llm/chat',
      '/api/cloud-llm/stream',
      '/api/v1/chat/completions',
      '/api/v1/tokens',
    ],
    sensitiveOpsLimiter,
  );

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      agent: 'Kova',
      geminiConfigured: Boolean(getGeminiOrGoogleApiKey()),
      nvidiaConfigured: Boolean(
        process.env.NVIDIA_API_KEY?.trim() || process.env.NVIDIA_NIM_API_KEY?.trim(),
      ),
      openrouterConfigured: isOpenRouterConfigured(),
      githubOAuthConfigured: Boolean(
        process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim(),
      ),
      sandboxEngine: 'esbuild+node-test',
      streamingEngine: 'sse-replay-buffer',
    });
  });

  app.get('/api/security/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    res.json({
      ...getCryptographicSecurityPosture(access.allowed),
      callerAuthorized: access.allowed,
    });
  });

  app.get('/api/stream/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/budget', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    if (!access.allowed) {
      res.json({
        maxInr: 6000,
        hardStopEnabled: true,
        spentInr: 0,
        totalPromptTokens: 0,
        totalOutputTokens: 0,
        totalThoughtTokens: 0,
        requestCount: 0,
        locked: false,
        openrouterMaxUsd: 5,
        openrouterSpentUsd: 0,
        openrouterRequests: 0,
        openrouterLocked: false,
        updatedAt: new Date().toISOString(),
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...getBudgetState(),
      callerAuthorized: true,
    });
  });

  app.post('/api/budget/config', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    const body = req.body as {
      maxInr?: unknown;
      hardStopEnabled?: unknown;
      openrouterMaxUsd?: unknown;
    };
    let nextMaxInr: number | undefined;
    if (body?.maxInr !== undefined) {
      const parsed = Number(body.maxInr);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
        res.status(400).json({ error: 'Budget cap must be between ₹0 and ₹1,000,000.' });
        return;
      }
      nextMaxInr = parsed;
    }
    let nextOpenRouterMaxUsd: number | undefined;
    if (body?.openrouterMaxUsd !== undefined) {
      const parsedUsd = Number(body.openrouterMaxUsd);
      if (!Number.isFinite(parsedUsd) || parsedUsd < 0 || parsedUsd > 1000) {
        res.status(400).json({ error: 'OpenRouter USD cap must be between $0 and $1,000.' });
        return;
      }
      nextOpenRouterMaxUsd = parsedUsd;
    }
    const nextHardStop =
      typeof body?.hardStopEnabled === 'boolean' ? body.hardStopEnabled : undefined;

    const updated = updateBudgetSettings({
      maxInr: nextMaxInr,
      hardStopEnabled: nextHardStop,
      openrouterMaxUsd: nextOpenRouterMaxUsd,
    });
    recordSecurityAuditEvent({
      event: 'budget_config_updated',
      outcome: 'allowed',
      route: '/api/budget/config',
      actorHint: 'owner',
    });
    res.json({ ...updated, callerAuthorized: true });
  });

  app.post('/api/budget/reset', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    recordSecurityAuditEvent({
      event: 'budget_usage_reset',
      outcome: 'allowed',
      route: '/api/budget/reset',
      actorHint: 'owner',
    });
    res.json({ ...resetBudgetUsage(), callerAuthorized: true });
  });

  // OpenRouter Live Model Catalog, Credits & $5 Hard Budget Status
  app.get('/api/openrouter/status', async (req, res) => {
    const keyOverride = (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
    const configured = isOpenRouterConfigured(keyOverride);
    const budget = getBudgetState();
    const withCredits = req.query.credits === '1';
    const credits =
      withCredits && configured ? await fetchOpenRouterKeyCredits(keyOverride) : undefined;
    res.json({
      configured,
      usingSessionKey: Boolean(keyOverride),
      defaultModel: DEFAULT_OPENROUTER_MODEL,
      budget: {
        maxUsd: budget.openrouterMaxUsd,
        spentUsd: budget.openrouterSpentUsd,
        requests: budget.openrouterRequests,
        locked: budget.openrouterLocked,
        hardStopEnabled: budget.hardStopEnabled,
      },
      credits,
    });
  });

  app.get('/api/openrouter/models', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const freeOnly = req.query.freeOnly === '1';
      const toolsOnly = req.query.toolsOnly === '1';

      const all = await fetchOpenRouterModelsCatalog({ forceRefresh: refresh });
      let filtered = all;
      if (freeOnly) {
        filtered = filtered.filter((m) => m.isFree);
      }
      if (toolsOnly) {
        filtered = filtered.filter((m) => m.supportsTools);
      }
      if (query) {
        filtered = filtered.filter(
          (m) =>
            m.id.toLowerCase().includes(query) ||
            m.name.toLowerCase().includes(query) ||
            (m.description || '').toLowerCase().includes(query),
        );
      }
      res.json({
        models: filtered.slice(0, 500),
        totalCount: all.length,
        filteredCount: filtered.length,
        freeCount: all.filter((m) => m.isFree).length,
        freeModels: all.filter((m) => m.isFree),
        ergoModels: all.filter((m) => /^amazon\/ergo/i.test(m.id)),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch OpenRouter models.',
      });
    }
  });

  app.get('/api/openrouter/credits', async (req, res) => {
    const keyOverride = (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
    const credits = await fetchOpenRouterKeyCredits(keyOverride);
    res.json(credits);
  });

  // Google AI Studio-Style GitHub OAuth + Repo Import & Push Integration
  app.get('/api/github/auth/status', async (req, res) => {
    try {
      const status = await getGitHubAuthStatus(req);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        connected: false,
        source: 'none',
        oauthAppConfigured: false,
        serverTokenConfigured: false,
        user: null,
        error: err instanceof Error ? err.message : 'Unable to inspect GitHub connection.',
      });
    }
  });

  app.get('/api/github/auth/start', (req, res) => {
    try {
      const { authorizeUrl, stateCookieHeader } = buildGitHubOAuthStart(req);
      res.setHeader('Set-Cookie', stateCookieHeader);
      res.redirect(authorizeUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'GitHub OAuth is not configured.';
      const safeMsg = msg.replace(/[<>&"]/g, (ch) =>
        ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&quot;',
      );
      res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8').send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090b10;color:#e2e8f0;padding:24px;"><h3>GitHub OAuth Not Available</h3><p>${safeMsg}</p><button onclick="window.close()">Close Window</button></body></html>`,
      );
    }
  });

  app.get('/api/github/auth/callback', async (req, res) => {
    try {
      const { sessionCookieHeader, clearStateCookieHeader, user } =
        await completeGitHubOAuthCallback(req);
      res.setHeader('Set-Cookie', [sessionCookieHeader, clearStateCookieHeader]);
      const payloadJson = JSON.stringify({
        type: 'kova:github-oauth',
        ok: true,
        user,
      }).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8').send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090b10;color:#e2e8f0;padding:24px;"><h3>GitHub Connected</h3><p>Authenticated as <strong>${user.login.replace(/[<>&"]/g, '')}</strong>. Returning to Kova Code Studio…</p><script>(function(){try{if(window.opener){window.opener.postMessage(${payloadJson}, window.location.origin);}}catch(e){}setTimeout(function(){window.close();},350);})();</script></body></html>`,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'GitHub OAuth callback failed.';
      const payloadJson = JSON.stringify({
        type: 'kova:github-oauth',
        ok: false,
        error: errMsg,
      }).replace(/</g, '\\u003c');
      const safeErr = errMsg.replace(/[<>&"]/g, (ch) =>
        ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&quot;',
      );
      res.status(400).setHeader('Content-Type', 'text/html; charset=utf-8').send(
        `<!doctype html><html><body style="font-family:sans-serif;background:#090b10;color:#fecaca;padding:24px;"><h3>GitHub Connection Error</h3><p>${safeErr}</p><script>(function(){try{if(window.opener){window.opener.postMessage(${payloadJson}, window.location.origin);}}catch(e){}})();</script></body></html>`,
      );
    }
  });

  const verifyGitHubPostOrigin = (req: express.Request, res: express.Response): boolean => {
    const origin = (req.header('origin') || '').trim();
    if (!origin) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = (req.header('x-forwarded-host') || req.get('host') || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (expectedHost && originHost !== expectedHost) {
        res.status(403).json({ error: 'Cross-origin GitHub mutation blocked.' });
        return false;
      }
    } catch {
      res.status(403).json({ error: 'Invalid request origin.' });
      return false;
    }
    return true;
  };

  app.post('/api/github/auth/pat', async (req, res) => {
    if (!verifyGitHubPostOrigin(req, res)) return;
    try {
      const body = req.body as { token?: unknown };
      const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
      if (!rawToken) {
        res.status(400).json({ error: 'GitHub Personal Access Token is required.' });
        return;
      }
      const { sessionCookieHeader, user } = await createPatSessionCookie(req, rawToken);
      res.setHeader('Set-Cookie', sessionCookieHeader);
      res.json({
        connected: true,
        source: 'pat_session',
        user,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid GitHub token.',
      });
    }
  });

  app.post('/api/github/auth/disconnect', (req, res) => {
    if (!verifyGitHubPostOrigin(req, res)) return;
    res.setHeader('Set-Cookie', buildDisconnectGitHubCookie(req));
    res.json({ ok: true, connected: false });
  });

  app.get('/api/github/repos', async (req, res) => {
    try {
      const resolved = await resolveGitHubTokenForRequest(req);
      if (!resolved) {
        res.status(401).json({
          error: 'Connect GitHub via OAuth or Personal Access Token first.',
        });
        return;
      }
      const query = typeof req.query.q === 'string' ? req.query.q : undefined;
      const repos = await listAccessibleGitHubRepos(resolved.token, query);
      res.json({ repos, source: resolved.source, user: resolved.user });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list GitHub repositories.',
      });
    }
  });

  app.get('/api/github/repos/:owner/:repo/branches', async (req, res) => {
    try {
      const resolved = await resolveGitHubTokenForRequest(req);
      if (!resolved) {
        res.status(401).json({
          error: 'Connect GitHub via OAuth or Personal Access Token first.',
        });
        return;
      }
      const branches = await listGitHubRepoBranches(
        resolved.token,
        req.params.owner,
        req.params.repo,
      );
      res.json({ branches });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list branches.',
      });
    }
  });

  app.post('/api/github/import', async (req, res) => {
    if (!verifyGitHubPostOrigin(req, res)) return;
    try {
      const resolved = await resolveGitHubTokenForRequest(req);
      if (!resolved) {
        res.status(401).json({
          error: 'Connect GitHub via OAuth or Personal Access Token before importing repositories.',
        });
        return;
      }
      const body = req.body as {
        ownerRepo?: unknown;
        branch?: unknown;
        subdir?: unknown;
        paths?: unknown;
      };
      const ownerRepo = typeof body?.ownerRepo === 'string' ? body.ownerRepo.trim() : '';
      if (!ownerRepo) {
        res.status(400).json({ error: 'ownerRepo (e.g. "owner/repo") is required.' });
        return;
      }
      const result = await importGitHubRepository(resolved.token, {
        ownerRepo,
        branch: typeof body?.branch === 'string' ? body.branch : undefined,
        subdir: typeof body?.subdir === 'string' ? body.subdir : undefined,
        paths: Array.isArray(body?.paths)
          ? body.paths.filter((p): p is string => typeof p === 'string').slice(0, 64)
          : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import GitHub repository.',
      });
    }
  });

  app.post('/api/github/push', async (req, res) => {
    if (!verifyGitHubPostOrigin(req, res)) return;
    try {
      const resolved = await resolveGitHubTokenForRequest(req);
      if (!resolved) {
        res.status(401).json({
          error: 'Connect GitHub via OAuth or Personal Access Token before pushing commits.',
        });
        return;
      }
      const body = req.body as {
        ownerRepo?: unknown;
        branch?: unknown;
        baseBranch?: unknown;
        commitMessage?: unknown;
        createPullRequest?: unknown;
        prTitle?: unknown;
        subdir?: unknown;
        files?: unknown;
        deletedPaths?: unknown;
      };
      if (!Array.isArray(body?.files) || body.files.length === 0) {
        res.status(400).json({ error: 'Provide project files to push.' });
        return;
      }
      const files: VirtualProjectFile[] = body.files
        .filter(
          (f): f is { path: string; content: string; language?: string } =>
            Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
        )
        .map((f) => ({
          path: f.path,
          content: f.content,
          language: typeof f.language === 'string' ? f.language : undefined,
        }));
      const result = await pushProjectToGitHubWithToken(resolved.token, {
        ownerRepo: typeof body.ownerRepo === 'string' ? body.ownerRepo : '',
        branch: typeof body.branch === 'string' ? body.branch : '',
        baseBranch: typeof body.baseBranch === 'string' ? body.baseBranch : 'main',
        commitMessage: typeof body.commitMessage === 'string' ? body.commitMessage : '',
        createPullRequest: Boolean(body.createPullRequest),
        prTitle: typeof body.prTitle === 'string' ? body.prTitle : undefined,
        subdir: typeof body.subdir === 'string' ? body.subdir : undefined,
        files,
        deletedPaths: Array.isArray(body.deletedPaths)
          ? body.deletedPaths.filter((p): p is string => typeof p === 'string')
          : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to push changes to GitHub.',
      });
    }
  });

  app.post('/api/agent/run', async (req, res) => {
    try {
      const body = req.body as Partial<AgentRunRequest>;
      const attachments = sanitizeChatAttachments(body?.attachments);
      const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';

      if (!body || (!rawPrompt && attachments.length === 0)) {
        res.status(400).json({ error: 'A non-empty prompt or file attachment is required.' });
        return;
      }

      if (rawPrompt.length > 16000) {
        res.status(400).json({ error: 'Prompt exceeds maximum length of 16,000 characters.' });
        return;
      }

      if (!body.soul || typeof body.soul.soulMarkdown !== 'string') {
        res.status(400).json({ error: 'Valid agent soul configuration is required.' });
        return;
      }

      const isOpenRouter = body.engine === 'openrouter';
      const openrouterApiKeyOverride =
        (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
      if (!isOpenRouter) {
        assertWithinBudget();
      }

      const executionMode: ExecutionMode =
        body.executionMode === 'auto_decision' || body.executionMode === 'harness'
          ? body.executionMode
          : 'standard';

      const sessionIndex: SessionSearchIndexItem[] = Array.isArray(body.sessionIndex)
        ? body.sessionIndex
            .filter(
              (item): item is SessionSearchIndexItem =>
                Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string',
            )
            .slice(0, 30)
            .map((item) => ({
              id: item.id.slice(0, 128),
              title: item.title.slice(0, 140),
              summary: typeof item.summary === 'string' ? item.summary.slice(0, 300) : '',
              updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 64) : '',
              snippet: typeof item.snippet === 'string' ? item.snippet.slice(0, 400) : '',
            }))
        : [];

      const safeRequest: AgentRunRequest = {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 128) : 'default',
        prompt: rawPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT,
        history: Array.isArray(body.history)
          ? body.history
              .filter(
                (h): h is { role: 'user' | 'assistant'; content: string } =>
                  Boolean(h) &&
                  (h.role === 'user' || h.role === 'assistant') &&
                  typeof h.content === 'string',
              )
              .slice(-12)
          : [],
        soul: body.soul,
        memories: Array.isArray(body.memories) ? body.memories.slice(0, 100) : [],
        skills: Array.isArray(body.skills) ? body.skills.slice(0, 50) : [],
        sessionIndex,
        thinkingLevel:
          body.thinkingLevel === 'LOW' ||
          body.thinkingLevel === 'MEDIUM' ||
          body.thinkingLevel === 'HIGH' ||
          body.thinkingLevel === 'XHIGH'
            ? body.thinkingLevel
            : 'HIGH',
        enableWebSearch:
          body.webSearchMode === 'live' ||
          body.webSearchMode === 'deep' ||
          Boolean(body.enableWebSearch),
        webSearchMode:
          body.webSearchMode === 'off' ||
          body.webSearchMode === 'live' ||
          body.webSearchMode === 'deep'
            ? body.webSearchMode
            : body.enableWebSearch
              ? 'live'
              : 'off',
        referenceUrls: Array.isArray(body.referenceUrls)
          ? body.referenceUrls.filter((u): u is string => typeof u === 'string').slice(0, 5)
          : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
        executionMode,
        contextBrief:
          typeof body.contextBrief === 'string' && body.contextBrief.trim()
            ? body.contextBrief.trim().slice(0, 4000)
            : undefined,
        approvedActionIds: Array.isArray(body.approvedActionIds)
          ? body.approvedActionIds
              .filter((id): id is string => typeof id === 'string')
              .slice(0, 20)
          : undefined,
        approvalPolicy: body.approvalPolicy ? sanitizeApprovalPolicy(body.approvalPolicy) : undefined,
        engine: isOpenRouter ? 'openrouter' : undefined,
        openrouterModel:
          typeof body.openrouterModel === 'string' && body.openrouterModel.trim()
            ? body.openrouterModel.trim().slice(0, 140)
            : undefined,
      };

      if (isOpenRouter) {
        const result = await runKovaAgent(safeRequest, {
          openrouterApiKeyOverride,
        });
        res.json(result);
        return;
      }

      if (executionMode === 'auto_decision') {
        const routing = await routeMissionDecision({
          prompt: safeRequest.prompt,
          skills: safeRequest.skills,
          contextBrief: safeRequest.contextBrief,
          memoryCount: safeRequest.memories.length,
        });

        const routedWebMode: WebSearchMode =
          safeRequest.webSearchMode === 'deep'
            ? 'deep'
            : routing.needsWebSearch
              ? 'live'
              : safeRequest.referenceUrls && safeRequest.referenceUrls.length > 0
                ? 'live'
                : 'off';

        const routedRequest: AgentRunRequest = {
          ...safeRequest,
          thinkingLevel: routing.recommendedThinking,
          enableWebSearch: routedWebMode !== 'off',
          webSearchMode: routedWebMode,
        };

        const result = routing.useHarness
          ? await runHarnessLoop(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
              decisionRouting: routing,
            })
          : await runKovaAgent(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
            });

        result.decisionRouting = routing;
        result.executionMode = 'auto_decision';
        if (result.tokenUsage) {
          const routerIn = routing.estimatedInputTokens ?? 0;
          result.tokenUsage.promptTokens += routerIn;
          result.tokenUsage.totalTokens += routerIn;
          result.tokenUsage.costInr = Number(
            ((result.tokenUsage.costInr ?? 0) + (routing.costInr ?? 0)).toFixed(6),
          );
        }
        result.toolTraces.unshift({
          id: generateEntityId('trace'),
          toolName: 'decision_router',
          label: `Decision Model routed -> ${routing.complexityTier} (${routing.recommendedThinking.toLowerCase()}, 0 output tok)`,
          inputSummary: `Web: ${routing.needsWebSearch ? 'on' : 'off'} (${routing.webSearchProbability}) · Harness²: ${routing.useHarness ? 'yes' : 'no'} (${routing.harnessProbability})`,
          outputSummary:
            routing.selectedSkillSlugs.length > 0
              ? `Preloaded skills: ${routing.selectedSkillSlugs.join(', ')}`
              : 'Progressive catalog kept lean (0 preloaded skills)',
          status: 'completed',
          durationMs: routing.durationMs,
        });
        res.json(result);
        return;
      }

      if (executionMode === 'harness') {
        const result = await runHarnessLoop(safeRequest);
        res.json(result);
        return;
      }

      const result = await runKovaAgent(safeRequest);
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Agent API Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/stream', async (req, res) => {
    const body = req.body as Partial<AgentRunRequest>;
    const attachments = sanitizeChatAttachments(body?.attachments);
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';

    if (!body || (!rawPrompt && attachments.length === 0)) {
      res.status(400).json({ error: 'A non-empty prompt or file attachment is required.' });
      return;
    }
    if (rawPrompt.length > 16000) {
      res.status(400).json({ error: 'Prompt exceeds maximum length of 16,000 characters.' });
      return;
    }
    if (!body.soul || typeof body.soul.soulMarkdown !== 'string') {
      res.status(400).json({ error: 'Valid agent soul configuration is required.' });
      return;
    }

    const isOpenRouter = body.engine === 'openrouter';
    const openrouterApiKeyOverride =
      (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
    try {
      if (!isOpenRouter) {
        assertWithinBudget();
      }
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
      return;
    }

    const executionMode: ExecutionMode =
      body.executionMode === 'auto_decision' || body.executionMode === 'harness'
        ? body.executionMode
        : 'standard';

    const sessionIndex: SessionSearchIndexItem[] = Array.isArray(body.sessionIndex)
      ? body.sessionIndex
          .filter(
            (item): item is SessionSearchIndexItem =>
              Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string',
          )
          .slice(0, 30)
          .map((item) => ({
            id: item.id.slice(0, 128),
            title: item.title.slice(0, 140),
            summary: typeof item.summary === 'string' ? item.summary.slice(0, 300) : '',
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 64) : '',
            snippet: typeof item.snippet === 'string' ? item.snippet.slice(0, 400) : '',
          }))
      : [];

    const safeRequest: AgentRunRequest = {
      sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 128) : 'default',
      prompt: rawPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT,
      history: Array.isArray(body.history)
        ? body.history
            .filter(
              (h): h is { role: 'user' | 'assistant'; content: string } =>
                Boolean(h) &&
                (h.role === 'user' || h.role === 'assistant') &&
                typeof h.content === 'string',
            )
            .slice(-12)
        : [],
      soul: body.soul,
      memories: Array.isArray(body.memories) ? body.memories.slice(0, 100) : [],
      skills: Array.isArray(body.skills) ? body.skills.slice(0, 50) : [],
      sessionIndex,
      thinkingLevel:
        body.thinkingLevel === 'LOW' ||
        body.thinkingLevel === 'MEDIUM' ||
        body.thinkingLevel === 'HIGH' ||
        body.thinkingLevel === 'XHIGH'
          ? body.thinkingLevel
          : 'HIGH',
      enableWebSearch:
        body.webSearchMode === 'live' ||
        body.webSearchMode === 'deep' ||
        Boolean(body.enableWebSearch),
      webSearchMode:
        body.webSearchMode === 'off' ||
        body.webSearchMode === 'live' ||
        body.webSearchMode === 'deep'
          ? body.webSearchMode
          : body.enableWebSearch
            ? 'live'
            : 'off',
      referenceUrls: Array.isArray(body.referenceUrls)
        ? body.referenceUrls.filter((u): u is string => typeof u === 'string').slice(0, 5)
        : undefined,
      attachments: attachments.length > 0 ? attachments : undefined,
      executionMode,
      contextBrief:
        typeof body.contextBrief === 'string' && body.contextBrief.trim()
          ? body.contextBrief.trim().slice(0, 4000)
          : undefined,
      approvedActionIds: Array.isArray(body.approvedActionIds)
        ? body.approvedActionIds
            .filter((id): id is string => typeof id === 'string')
            .slice(0, 20)
        : undefined,
      approvalPolicy: body.approvalPolicy ? sanitizeApprovalPolicy(body.approvalPolicy) : undefined,
      engine: isOpenRouter ? 'openrouter' : undefined,
      openrouterModel:
        typeof body.openrouterModel === 'string' && body.openrouterModel.trim()
          ? body.openrouterModel.trim().slice(0, 140)
          : undefined,
    };

    const stream = beginNdjsonStream(req, res);

    try {
      let result;
      if (isOpenRouter) {
        result = await runKovaAgent(safeRequest, {
          onEvent: stream.emit,
          openrouterApiKeyOverride,
        });
      } else if (executionMode === 'auto_decision') {
        const routeStepId = generateEntityId('step');
        stream.emit({
          type: 'phase',
          phase: 'Routing mission via Decision Model…',
        });
        stream.emit({
          type: 'tool_start',
          id: routeStepId,
          toolName: 'decision_router',
          label: 'Evaluating mission complexity, web search & skills…',
        });
        const routing = await routeMissionDecision({
          prompt: safeRequest.prompt,
          skills: safeRequest.skills,
          contextBrief: safeRequest.contextBrief,
          memoryCount: safeRequest.memories.length,
        });
        stream.emit({
          type: 'tool_done',
          id: routeStepId,
          toolName: 'decision_router',
          label: `Routed -> ${routing.complexityTier} (${routing.recommendedThinking.toLowerCase()})`,
          status: 'completed',
          durationMs: routing.durationMs,
        });

        const routedWebMode: WebSearchMode =
          safeRequest.webSearchMode === 'deep'
            ? 'deep'
            : routing.needsWebSearch
              ? 'live'
              : safeRequest.referenceUrls && safeRequest.referenceUrls.length > 0
                ? 'live'
                : 'off';

        const routedRequest: AgentRunRequest = {
          ...safeRequest,
          thinkingLevel: routing.recommendedThinking,
          enableWebSearch: routedWebMode !== 'off',
          webSearchMode: routedWebMode,
        };

        result = routing.useHarness
          ? await runHarnessLoop(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
              decisionRouting: routing,
              onEvent: stream.emit,
            })
          : await runKovaAgent(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
              onEvent: stream.emit,
            });

        result.decisionRouting = routing;
        result.executionMode = 'auto_decision';
        if (result.tokenUsage) {
          const routerIn = routing.estimatedInputTokens ?? 0;
          result.tokenUsage.promptTokens += routerIn;
          result.tokenUsage.totalTokens += routerIn;
          result.tokenUsage.costInr = Number(
            ((result.tokenUsage.costInr ?? 0) + (routing.costInr ?? 0)).toFixed(6),
          );
        }
        result.toolTraces.unshift({
          id: generateEntityId('trace'),
          toolName: 'decision_router',
          label: `Decision Model routed -> ${routing.complexityTier} (${routing.recommendedThinking.toLowerCase()}, 0 output tok)`,
          inputSummary: `Web: ${routing.needsWebSearch ? 'on' : 'off'} (${routing.webSearchProbability}) · Harness²: ${routing.useHarness ? 'yes' : 'no'} (${routing.harnessProbability})`,
          outputSummary:
            routing.selectedSkillSlugs.length > 0
              ? `Preloaded skills: ${routing.selectedSkillSlugs.join(', ')}`
              : 'Progressive catalog kept lean (0 preloaded skills)',
          status: 'completed',
          durationMs: routing.durationMs,
        });
      } else if (executionMode === 'harness') {
        result = await runHarnessLoop(safeRequest, { onEvent: stream.emit });
      } else {
        result = await runKovaAgent(safeRequest, { onEvent: stream.emit });
      }

      stream.emit({ type: 'result', payload: result });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Agent Stream Error]', err instanceof Error ? err.message : String(err));
      stream.emit({ type: 'error', error: formatted.message });
    } finally {
      stream.end();
    }
  });

  app.post('/api/decision/evaluate', async (req, res) => {
    try {
      const body = req.body as Partial<DecisionEvaluationRequest>;
      if (!body || typeof body.input !== 'string' || !body.input.trim()) {
        res.status(400).json({ error: 'Non-empty decision input text is required.' });
        return;
      }
      if (!Array.isArray(body.questions) || body.questions.length === 0) {
        res.status(400).json({ error: 'At least one decision question is required.' });
        return;
      }

      const validQuestions = body.questions.filter(
        (q) =>
          q &&
          typeof q.id === 'string' &&
          (q.type === 'noul' || q.type === 'choice' || q.type === 'score') &&
          typeof q.instructions === 'string' &&
          q.instructions.trim().length > 0,
      );

      if (validQuestions.length === 0) {
        res.status(400).json({ error: 'Provide at least one valid noul, choice, or score question.' });
        return;
      }

      assertWithinBudget();

      const result = await evaluateCustomDecision({
        input: body.input.trim(),
        questions: validQuestions,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Decision API Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/decision/automation-gate', async (req, res) => {
    try {
      const body = req.body as {
        name?: unknown;
        prompt?: unknown;
        conditionPrompt?: unknown;
        lastRunSummary?: unknown;
      };
      if (
        !body ||
        typeof body.prompt !== 'string' ||
        typeof body.conditionPrompt !== 'string' ||
        !body.conditionPrompt.trim()
      ) {
        res.status(400).json({ error: 'Automation prompt and decision condition are required.' });
        return;
      }
      assertWithinBudget();
      const gate = await evaluateAutomationGate({
        name: typeof body.name === 'string' ? body.name : 'Scheduled Task',
        prompt: body.prompt,
        conditionPrompt: body.conditionPrompt.trim(),
        lastRunSummary: typeof body.lastRunSummary === 'string' ? body.lastRunSummary : '',
      });
      res.json(gate);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Automation Gate Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/monitor', async (req, res) => {
    try {
      const body = req.body as Partial<MonitorAnalyzeRequest>;
      if (!body || typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'A captured screen or camera image is required.' });
        return;
      }

      assertWithinBudget();

      const mimeType =
        body.mimeType === 'image/png' ||
        body.mimeType === 'image/webp' ||
        body.mimeType === 'image/jpeg'
          ? body.mimeType
          : 'image/jpeg';

      const tokenMode =
        body.tokenMode === 'eco' || body.tokenMode === 'balanced' ? body.tokenMode : 'crisp';

      const observation = await analyzeDeviceFrame({
        imageBase64: body.imageBase64,
        mimeType,
        goal: typeof body.goal === 'string' ? body.goal : undefined,
        deviceContext: typeof body.deviceContext === 'string' ? body.deviceContext : undefined,
        source: body.source === 'screen' ? 'screen' : 'snapshot',
        tokenMode,
        previousSummary: typeof body.previousSummary === 'string' ? body.previousSummary : undefined,
      });

      res.json(observation);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Vision Monitor Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/minis/generate', async (req, res) => {
    try {
      const body = req.body as {
        prompt?: unknown;
        existingHtml?: unknown;
        existingName?: unknown;
      };
      if (!body || typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'Describe what you want your Mini app to do.' });
        return;
      }

      assertWithinBudget();

      const generated = await generateMiniApp({
        prompt: body.prompt,
        existingHtml: typeof body.existingHtml === 'string' ? body.existingHtml : undefined,
        existingName: typeof body.existingName === 'string' ? body.existingName : undefined,
      });

      res.json(generated);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Mini Builder Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/code/verify', async (req, res) => {
    try {
      const body = req.body as {
        files?: unknown;
        runTests?: unknown;
      };
      if (!body || !Array.isArray(body.files) || body.files.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty project files array to verify.' });
        return;
      }

      const files: VirtualProjectFile[] = body.files
        .filter(
          (f): f is { path: string; content: string; language?: string } =>
            Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
        )
        .map((f) => ({
          path: f.path,
          content: f.content,
          language: typeof f.language === 'string' ? f.language : undefined,
        }));

      const result = await verifyProjectInSandbox(files, {
        runTests: body.runTests !== false,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Code Sandbox Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/code/audit', (req, res) => {
    try {
      const body = req.body as { files?: unknown };
      if (!body || !Array.isArray(body.files) || body.files.length === 0) {
        res.status(400).json({ error: 'Provide a non-empty project files array to audit.' });
        return;
      }

      const files: VirtualProjectFile[] = body.files
        .filter(
          (f): f is { path: string; content: string; language?: string } =>
            Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
        )
        .map((f) => ({
          path: f.path,
          content: f.content,
          language: typeof f.language === 'string' ? f.language : undefined,
        }));

      res.json(auditProjectDefects(files));
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Code Audit Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/code/agent', async (req, res) => {
    try {
      const body = req.body as Partial<CodeAgentRequest>;
      const attachments = sanitizeChatAttachments(body?.attachments);
      const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
      if (!body || (!rawPrompt && attachments.length === 0)) {
        res.status(400).json({ error: 'Provide a coding task or file attachment for Kova Code Agent.' });
        return;
      }
      if (rawPrompt.length > 16000) {
        res.status(400).json({ error: 'Prompt exceeds maximum length of 16,000 characters.' });
        return;
      }
      if (!Array.isArray(body.files)) {
        res.status(400).json({ error: 'Valid project files array is required.' });
        return;
      }

      const isOpenRouter = body.engine === 'openrouter';
      const openrouterApiKeyOverride =
        (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
      if (!isOpenRouter) {
        assertWithinBudget();
      }

      const files: VirtualProjectFile[] = body.files
        .filter(
          (f): f is { path: string; content: string; language?: string } =>
            Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
        )
        .map((f) => ({
          path: f.path,
          content: f.content,
          language: typeof f.language === 'string' ? f.language : undefined,
        }));

      const mode: CodeAgentMode = body.mode === 'plan' ? 'plan' : 'build';
      const webSearchMode: WebSearchMode =
        body.webSearchMode === 'live' || body.webSearchMode === 'deep'
          ? body.webSearchMode
          : 'off';

      const result = await runCodeAgent(
        {
          projectName:
            typeof body.projectName === 'string' && body.projectName.trim()
              ? body.projectName.trim().slice(0, 120)
              : 'Kova Code Project',
          prompt: rawPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT,
          files,
          history: Array.isArray(body.history)
            ? body.history
                .filter(
                  (h): h is { role: 'user' | 'assistant'; content: string } =>
                    Boolean(h) &&
                    (h.role === 'user' || h.role === 'assistant') &&
                    typeof h.content === 'string',
                )
                .slice(-8)
            : [],
          mode,
          thinkingLevel:
            body.thinkingLevel === 'LOW' ||
            body.thinkingLevel === 'MEDIUM' ||
            body.thinkingLevel === 'HIGH' ||
            body.thinkingLevel === 'XHIGH'
              ? body.thinkingLevel
              : 'HIGH',
          webSearchMode,
          referenceUrls: Array.isArray(body.referenceUrls)
            ? body.referenceUrls.filter((u): u is string => typeof u === 'string').slice(0, 5)
            : undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
          autoRunTests: body.autoRunTests !== false,
          engine: isOpenRouter ? 'openrouter' : 'cloud_gemini',
          openrouterModel:
            typeof body.openrouterModel === 'string' && body.openrouterModel.trim()
              ? body.openrouterModel.trim().slice(0, 140)
              : undefined,
        },
        { openrouterApiKeyOverride },
      );

      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Code Agent Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/code/agent/stream', async (req, res) => {
    const body = req.body as Partial<CodeAgentRequest>;
    const attachments = sanitizeChatAttachments(body?.attachments);
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!body || (!rawPrompt && attachments.length === 0)) {
      res.status(400).json({ error: 'Provide a coding task or file attachment for Kova Code Agent.' });
      return;
    }
    if (rawPrompt.length > 16000) {
      res.status(400).json({ error: 'Prompt exceeds maximum length of 16,000 characters.' });
      return;
    }
    if (!Array.isArray(body.files)) {
      res.status(400).json({ error: 'Valid project files array is required.' });
      return;
    }

    const isOpenRouter = body.engine === 'openrouter';
    const openrouterApiKeyOverride =
      (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;
    try {
      if (!isOpenRouter) {
        assertWithinBudget();
      }
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
      return;
    }

    const files: VirtualProjectFile[] = body.files
      .filter(
        (f): f is { path: string; content: string; language?: string } =>
          Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
      )
      .map((f) => ({
        path: f.path,
        content: f.content,
        language: typeof f.language === 'string' ? f.language : undefined,
      }));

    const mode: CodeAgentMode = body.mode === 'plan' ? 'plan' : 'build';
    const webSearchMode: WebSearchMode =
      body.webSearchMode === 'live' || body.webSearchMode === 'deep'
        ? body.webSearchMode
        : 'off';

    const stream = beginNdjsonStream(req, res);

    try {
      const result = await runCodeAgent(
        {
          projectName:
            typeof body.projectName === 'string' && body.projectName.trim()
              ? body.projectName.trim().slice(0, 120)
              : 'Kova Code Project',
          prompt: rawPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT,
          files,
          history: Array.isArray(body.history)
            ? body.history
                .filter(
                  (h): h is { role: 'user' | 'assistant'; content: string } =>
                    Boolean(h) &&
                    (h.role === 'user' || h.role === 'assistant') &&
                    typeof h.content === 'string',
                )
                .slice(-8)
            : [],
          mode,
          thinkingLevel:
            body.thinkingLevel === 'LOW' ||
            body.thinkingLevel === 'MEDIUM' ||
            body.thinkingLevel === 'HIGH' ||
            body.thinkingLevel === 'XHIGH'
              ? body.thinkingLevel
              : 'HIGH',
          webSearchMode,
          referenceUrls: Array.isArray(body.referenceUrls)
            ? body.referenceUrls.filter((u): u is string => typeof u === 'string').slice(0, 5)
            : undefined,
          attachments: attachments.length > 0 ? attachments : undefined,
          autoRunTests: body.autoRunTests !== false,
          engine: isOpenRouter ? 'openrouter' : 'cloud_gemini',
          openrouterModel:
            typeof body.openrouterModel === 'string' && body.openrouterModel.trim()
              ? body.openrouterModel.trim().slice(0, 140)
              : undefined,
        },
        { onEvent: stream.emit, openrouterApiKeyOverride },
      );

      stream.emit({ type: 'result', payload: result });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Code Agent Stream Error]', err instanceof Error ? err.message : String(err));
      stream.emit({ type: 'error', error: formatted.message });
    } finally {
      stream.end();
    }
  });

  app.post('/api/code/compact', async (req, res) => {
    const startedAt = Date.now();
    try {
      const body = req.body as {
        messages?: unknown;
        files?: unknown;
        focus?: unknown;
        projectName?: unknown;
        engine?: unknown;
        openrouterModel?: unknown;
      };
      if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
        res.status(400).json({ error: 'Provide at least one conversation message to compact.' });
        return;
      }

      const messages = body.messages
        .filter(
          (m): m is { role: 'user' | 'assistant'; content: string } =>
            Boolean(m) &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string',
        )
        .slice(-40)
        .map((m) => ({
          role: m.role,
          content: m.content.slice(0, 6000),
        }));

      if (messages.length === 0) {
        res.status(400).json({ error: 'No valid messages found to compact.' });
        return;
      }

      const files: VirtualProjectFile[] = Array.isArray(body.files)
        ? body.files
            .filter(
              (f): f is { path: string; content: string; language?: string } =>
                Boolean(f) && typeof f.path === 'string' && typeof f.content === 'string',
            )
            .slice(0, 48)
            .map((f) => ({
              path: f.path,
              content: f.content.slice(0, 60000),
              language: typeof f.language === 'string' ? f.language : undefined,
            }))
        : [];

      const focus =
        typeof body.focus === 'string' && body.focus.trim()
          ? body.focus.trim().slice(0, 300)
          : undefined;

      const tokensBefore = messages.reduce(
        (sum, m) => sum + estimateTextTokens(m.content) + 12,
        0,
      );

      const transcript = messages
        .map((m) => `[${m.role.toUpperCase()}]: ${m.content.slice(0, 2400)}`)
        .join('\n\n')
        .slice(0, 32000);

      const repoMap = files.length > 0 ? buildCompactRepoMap(files, 1800) : '';
      const systemInstruction = [
        'You are performing Claude Code-style lossless /compact context compression for Kova.',
        'Compress the transcript into a crisp, dense Markdown Working Memory Checkpoint with 4 short sections:',
        '1. **Core Objective & Constraints**',
        '2. **Technical Decisions & Architecture**',
        '3. **Key Files, Diffs & Verification State**',
        '4. **Open Next Steps & Unresolved Items**',
        'Preserve exact file paths, symbol names, bug IDs, and explicit user requirements. Strip all chatter.',
      ].join('\n');

      const prompt = [
        typeof body.projectName === 'string' && body.projectName.trim()
          ? `Workspace / Project: ${body.projectName.trim().slice(0, 120)}`
          : '',
        focus ? `User Compaction Focus: ${focus}` : '',
        repoMap ? `Active Repository Map:\n${repoMap}` : '',
        `Transcript to Compact (${messages.length} turns):\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const isOpenRouterCompact = body.engine === 'openrouter';
      const openrouterKeyOverride =
        (req.header('x-openrouter-key') || '').trim().slice(0, 300) || undefined;

      if (isOpenRouterCompact) {
        if (!isOpenRouterConfigured(openrouterKeyOverride)) {
          const fallback = buildDeterministicCompactionSummary({ messages, files, focus });
          const tokensAfter = estimateTextTokens(fallback) + 12;
          res.json({
            summary: fallback,
            tokensBefore,
            tokensAfter,
            savedTokens: Math.max(0, tokensBefore - tokensAfter),
            modelUsed: 'deterministic-compactor',
            durationMs: Date.now() - startedAt,
          });
          return;
        }
        const orReply = await invokeOpenRouterChat({
          model:
            typeof body.openrouterModel === 'string' && body.openrouterModel.trim()
              ? body.openrouterModel.trim().slice(0, 140)
              : DEFAULT_OPENROUTER_MODEL,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: prompt },
          ],
          temperature: 0.1,
          maxTokens: 2048,
          apiKeyOverride: openrouterKeyOverride,
        });
        const summary =
          orReply.content.trim() || buildDeterministicCompactionSummary({ messages, files, focus });
        const tokensAfter = estimateTextTokens(summary) + 12;
        res.json({
          summary,
          tokensBefore,
          tokensAfter,
          savedTokens: Math.max(0, tokensBefore - tokensAfter),
          modelUsed: orReply.modelUsed,
          durationMs: Date.now() - startedAt,
          tokenUsage: {
            promptTokens: orReply.promptTokens,
            outputTokens: orReply.completionTokens,
            thoughtTokens: orReply.reasoningTokens,
            totalTokens: orReply.promptTokens + orReply.completionTokens,
            costInr: orReply.costInr,
          },
        });
        return;
      }

      // If Gemini API key is not configured or budget is locked, fall back cleanly to deterministic compaction
      if (!getGeminiOrGoogleApiKey()) {
        const fallback = buildDeterministicCompactionSummary({ messages, files, focus });
        const tokensAfter = estimateTextTokens(fallback) + 12;
        res.json({
          summary: fallback,
          tokensBefore,
          tokensAfter,
          savedTokens: Math.max(0, tokensBefore - tokensAfter),
          modelUsed: 'deterministic-compactor',
          durationMs: Date.now() - startedAt,
        });
        return;
      }

      assertWithinBudget();
      const ai = getGeminiClient();

      const response = await ai.models.generateContent({
        model: PRIMARY_FREE_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const usage = extractUsageMetadata(response);
      recordGeminiUsage({
        model: PRIMARY_FREE_MODEL,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        thoughtTokens: usage.thoughtTokens,
      });

      const summary =
        (response.text ?? '').trim() ||
        buildDeterministicCompactionSummary({ messages, files, focus });
      const tokensAfter = estimateTextTokens(summary) + 12;

      res.json({
        summary,
        tokensBefore,
        tokensAfter,
        savedTokens: Math.max(0, tokensBefore - tokensAfter),
        modelUsed: PRIMARY_FREE_MODEL,
        durationMs: Date.now() - startedAt,
        tokenUsage: usage,
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Compact Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Grounded Autonomous Sales Agent (Site Analysis, Email Crawler, Prospecting, Research, Outreach & Reply Closer)
  app.post('/api/sales/run', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const validActions = new Set([
        'prospect',
        'research',
        'outreach',
        'objections',
        'find_emails',
        'analyze_my_site',
        'analyze_reply',
        'qualify',
        'proposal',
        'call_prep',
      ]);
      const action = String(body.action ?? '').trim();
      if (!validActions.has(action)) {
        res.status(400).json({
          error:
            'Invalid sales action. Use prospect, research, outreach, objections, find_emails, analyze_my_site, analyze_reply, qualify, proposal, or call_prep.',
        });
        return;
      }

      const rawOffer = (body.offer && typeof body.offer === 'object'
        ? (body.offer as Record<string, unknown>)
        : {}) as Record<string, unknown>;

      const offer = {
        productName: String(rawOffer.productName ?? 'Our Product').trim().slice(0, 160),
        productUrl: String(rawOffer.productUrl ?? '').trim().slice(0, 240) || undefined,
        valueProposition: String(rawOffer.valueProposition ?? '').trim().slice(0, 500),
        targetIcp: String(rawOffer.targetIcp ?? '').trim().slice(0, 300),
        geography: String(rawOffer.geography ?? 'Global').trim().slice(0, 120),
        pricePoint: String(rawOffer.pricePoint ?? '').trim().slice(0, 120),
        senderName: String(rawOffer.senderName ?? '').trim().slice(0, 80),
        senderRole: String(rawOffer.senderRole ?? '').trim().slice(0, 80),
        bookingLink: String(rawOffer.bookingLink ?? '').trim().slice(0, 240),
      };

      const rawTone = String(body.tone ?? 'consultative').trim();
      const tone = (['consultative', 'direct', 'executive', 'friendly'].includes(rawTone)
        ? rawTone
        : 'consultative') as 'consultative' | 'direct' | 'executive' | 'friendly';

      const rawWebsiteUrl = typeof body.websiteUrl === 'string' ? body.websiteUrl.slice(0, 400) : undefined;
      if (action === 'research' || action === 'find_emails' || action === 'analyze_my_site') {
        const candidateUrl =
          rawWebsiteUrl ||
          (action === 'analyze_my_site'
            ? offer.productUrl ?? ''
            : String((body.lead as Record<string, unknown> | undefined)?.websiteUrl ?? ''));
        const urlCheck = validatePublicWebsiteUrl(candidateUrl);
        if (!urlCheck.ok) {
          res.status(400).json({ error: urlCheck.error });
          return;
        }
      }

      const result = await runSalesAgentAction({
        action: action as
          | 'prospect'
          | 'research'
          | 'outreach'
          | 'objections'
          | 'find_emails'
          | 'analyze_my_site'
          | 'analyze_reply'
          | 'qualify'
          | 'proposal'
          | 'call_prep',
        offer,
        query: typeof body.query === 'string' ? body.query.slice(0, 500) : undefined,
        industry: typeof body.industry === 'string' ? body.industry.slice(0, 120) : undefined,
        websiteUrl: rawWebsiteUrl,
        lead: body.lead && typeof body.lead === 'object' ? (body.lead as Record<string, unknown>) : undefined,
        tone,
        maxLeads: typeof body.maxLeads === 'number' ? body.maxLeads : undefined,
        replyText: typeof body.replyText === 'string' ? body.replyText.slice(0, 6000) : undefined,
        replySubject: typeof body.replySubject === 'string' ? body.replySubject.slice(0, 220) : undefined,
        replyFrom: typeof body.replyFrom === 'string' ? body.replyFrom.slice(0, 180) : undefined,
        threadSummary: typeof body.threadSummary === 'string' ? body.threadSummary.slice(0, 4000) : undefined,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Kova Sales Agent Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Pine AI-style Sales Voice Desk Endpoints (Gemini 4 Live, 3.5 Transcribe, 3.8 TTS, & Low-Cost Carrier PSTN)
  app.get('/api/sales/voice/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    const voiceStatus = getVoiceGatewayStatus();
    if (!access.allowed) {
      res.json({
        ...voiceStatus,
        pstnConfigured: false,
        pstnProvider: null,
        activeCarrier: null,
        carriers: {
          telnyx: false,
          plivo: false,
          twilio: false,
        },
        testingLockActive: access.testingLockActive,
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...voiceStatus,
      testingLockActive: access.testingLockActive,
      callerAuthorized: true,
    });
  });

  app.get('/api/sales/voice/voices', async (req, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const result = await listLiveVoicePresets(search);
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sales/voice/transcribe', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim() : 'audio/webm';
      const mimeType = /^audio\/[a-z0-9.+-]+$/i.test(rawMime) ? rawMime : 'audio/webm';
      if (!audioBase64) {
        res.status(400).json({ error: 'Upload or record an audio clip first.' });
        return;
      }

      const transcribed = await transcribeUploadedAudio({
        audioBase64,
        mimeType,
        prompt:
          'Transcribe this sales phone call cleanly with speaker labels (Agent / Prospect) where distinguishable, preserving pricing numbers, dates, objections, and email addresses accurately.',
      });

      let analysis = undefined;
      if (body.autoAnalyze !== false && body.offer && typeof body.offer === 'object') {
        try {
          const analyzed = await analyzeSalesCallTranscript({
            transcriptText: transcribed.transcript,
            offer: body.offer as never,
            lead: body.lead && typeof body.lead === 'object' ? (body.lead as never) : null,
            missionId: typeof body.missionId === 'string' ? (body.missionId as never) : undefined,
          });
          analysis = analyzed.analysis;
        } catch {
          // Return transcript cleanly even if secondary analysis fails
        }
      }

      res.json({
        transcript: transcribed.transcript,
        modelUsed: transcribed.modelUsed,
        analysis,
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Sales Voice Transcribe Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sales/voice/analyze-call', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const transcriptText = typeof body.transcriptText === 'string' ? body.transcriptText : '';
      if (!transcriptText.trim()) {
        res.status(400).json({ error: 'Call transcript text is required for analysis.' });
        return;
      }
      const offer = (body.offer && typeof body.offer === 'object'
        ? body.offer
        : {
            productName: 'Our Product',
            valueProposition: '',
            targetIcp: '',
            geography: 'Global',
            pricePoint: '',
            senderName: '',
            senderRole: '',
            bookingLink: '',
          }) as never;

      const result = await analyzeSalesCallTranscript({
        transcriptText,
        offer,
        lead: body.lead && typeof body.lead === 'object' ? (body.lead as never) : null,
        missionId: typeof body.missionId === 'string' ? (body.missionId as never) : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sales/voice/live-coach', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const recentTranscript =
        typeof body.recentTranscript === 'string' ? body.recentTranscript : '';
      if (!recentTranscript.trim()) {
        res.status(400).json({ error: 'Provide recent transcript text for live coaching.' });
        return;
      }
      const offer = (body.offer && typeof body.offer === 'object'
        ? body.offer
        : {
            productName: 'Our Product',
            valueProposition: '',
            targetIcp: '',
            geography: 'Global',
            pricePoint: '',
            senderName: '',
            senderRole: '',
            bookingLink: '',
          }) as never;

      const result = await generateLiveCallCoachAdvice({
        recentTranscript,
        offer,
        lead: body.lead && typeof body.lead === 'object' ? (body.lead as never) : null,
        missionId: typeof body.missionId === 'string' ? (body.missionId as never) : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sales/voice/voicemail', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const script = typeof body.script === 'string' ? body.script.trim() : '';
      if (!script) {
        res.status(400).json({ error: 'Provide a voicemail or rehearsal script to synthesize.' });
        return;
      }

      if (body.mode === 'rehearsal') {
        const result = await generatePodcastDialogueTts({
          script,
          hostVoice: (typeof body.voiceName === 'string' ? body.voiceName : 'Puck') as never,
          guestVoice: (typeof body.prospectVoiceName === 'string' ? body.prospectVoiceName : 'Kore') as never,
          hostStyle: 'Confident, consultative veteran sales executive',
          guestStyle: 'Busy, pragmatic B2B buyer asking sharp questions',
        });
        res.json(result);
        return;
      }

      const result = await generateSpeechTts({
        text: script,
        voiceName: (typeof body.voiceName === 'string' ? body.voiceName : 'Zephyr') as never,
        style:
          typeof body.style === 'string' && body.style.trim()
            ? body.style.trim()
            : 'Warm, natural, crisp executive sales voicemail',
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sales/voice/pstn-dial', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawProvider = typeof body.provider === 'string' ? body.provider : 'auto';
      const provider =
        rawProvider === 'telnyx' || rawProvider === 'plivo' || rawProvider === 'twilio'
          ? rawProvider
          : 'auto';
      const result = await placeLowCostPstnSalesCall({
        toPhone: typeof body.toPhone === 'string' ? body.toPhone : '',
        openingMessage: typeof body.openingMessage === 'string' ? body.openingMessage : '',
        dtmfDigits: typeof body.dtmfDigits === 'string' ? body.dtmfDigits : undefined,
        provider,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Free Shareable WebRTC & Live AI Call Rooms ($0 telecom cost)
  app.post('/api/sales/voice/rooms', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const room = createShareableCallRoom({
        offer: body.offer && typeof body.offer === 'object' ? (body.offer as never) : undefined,
        lead: body.lead && typeof body.lead === 'object' ? (body.lead as never) : null,
        missionId: typeof body.missionId === 'string' ? (body.missionId as never) : undefined,
        customObjective: typeof body.customObjective === 'string' ? body.customObjective : undefined,
        voiceName: typeof body.voiceName === 'string' ? body.voiceName : undefined,
      });
      const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
      res.status(201).json({
        room,
        shareUrl: `${proto}://${host}/call/${room.roomId}`,
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/sales/voice/rooms/:roomId', (req, res) => {
    const room = getPublicCallRoom(req.params.roomId);
    if (!room) {
      res.status(404).json({ error: 'This voice call link has expired or does not exist.' });
      return;
    }
    res.json({ room });
  });

  // Serverless-compatible HTTPS Voice Turn (works natively on Vercel & Cloud Run without WebSockets)
  app.post('/api/sales/voice/turn', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawRoomId = typeof body.roomId === 'string' ? body.roomId.trim() : '';

      if (rawRoomId) {
        const room = resolveShareableCallRoomRecord(rawRoomId);
        if (!room) {
          res.status(404).json({ error: 'This voice call room link has expired or does not exist.' });
          return;
        }
      } else {
        if (!(await enforceSalesOutboundAccess(req, res))) return;
      }

      const result = await runServerlessVoiceTurn({
        mode: typeof body.mode === 'string' ? (body.mode as never) : undefined,
        roomId: rawRoomId || undefined,
        audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
        audioMimeType: typeof body.audioMimeType === 'string' ? body.audioMimeType : undefined,
        userText: typeof body.userText === 'string' ? body.userText : undefined,
        isOpening: body.isOpening === true,
        whisperInstruction:
          typeof body.whisperInstruction === 'string' ? body.whisperInstruction : undefined,
        history: Array.isArray(body.history) ? (body.history as never) : undefined,
        offer: body.offer && typeof body.offer === 'object' ? (body.offer as never) : undefined,
        lead: body.lead && typeof body.lead === 'object' ? (body.lead as never) : null,
        missionId: typeof body.missionId === 'string' ? (body.missionId as never) : undefined,
        customObjective:
          typeof body.customObjective === 'string' ? body.customObjective : undefined,
        negotiationFloor:
          typeof body.negotiationFloor === 'string' ? body.negotiationFloor : undefined,
        targetPhone: typeof body.targetPhone === 'string' ? body.targetPhone : undefined,
        voiceName: typeof body.voiceName === 'string' ? body.voiceName : undefined,
        targetLanguageCode:
          typeof body.targetLanguageCode === 'string' ? body.targetLanguageCode : undefined,
      });

      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      console.error('[Sales Voice Turn Error]', err instanceof Error ? err.message : String(err));
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Free & Low-Cost Open-Source Mailing (Nodemailer SMTP / Brevo / Resend + IMAP Reply Sync)
  app.get('/api/sales/mail/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    if (!access.allowed) {
      res.json({
        configured: false,
        provider: 'none',
        providerLabel: 'Not configured',
        fromAddress: null,
        allowedDomains: [],
        imapConfigured: false,
        imapHostLabel: null,
        testingLockActive: access.testingLockActive,
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...getSalesMailStatus(),
      testingLockActive: access.testingLockActive,
      callerAuthorized: true,
    });
  });

  app.post('/api/sales/mail/check-domain', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const domainOrEmail = typeof body.domainOrEmail === 'string' ? body.domainOrEmail : '';
      const providerId = typeof body.providerId === 'string' ? body.providerId : undefined;
      const result = await checkCustomDomainMailDns({ domainOrEmail, providerId });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to check domain DNS.';
      const status = /valid public custom email/i.test(message) ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sales/mail/send', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sent = await sendSalesServerEmail({
        to: typeof body.to === 'string' ? body.to : '',
        subject: typeof body.subject === 'string' ? body.subject : '',
        body: typeof body.body === 'string' ? body.body : '',
        inReplyTo: typeof body.inReplyTo === 'string' ? body.inReplyTo : undefined,
        senderName: typeof body.senderName === 'string' ? body.senderName : undefined,
        fromAddress: typeof body.fromAddress === 'string' ? body.fromAddress : undefined,
        replyTo: typeof body.replyTo === 'string' ? body.replyTo : undefined,
      });
      res.json({ ok: true, ...sent });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to send email.';
      const isClientError =
        /valid recipient|subject is required|body is required|not configured/i.test(message);
      const status = isClientError ? 400 : formatAgentApiError(err).status;
      console.error('[Sales Mail Send Error]', message);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/sales/mail/sync-replies', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawCustom =
        body.customTransport && typeof body.customTransport === 'object'
          ? (body.customTransport as CustomMailTransportOverride)
          : undefined;
      const hasCustomImap = Boolean(
        rawCustom?.imapHost?.trim() && rawCustom?.imapUser?.trim() && rawCustom?.imapPass?.trim(),
      );
      if (!hasCustomImap && !(await enforceSalesOutboundAccess(req, res))) return;
      const maxMessages = typeof body.maxMessages === 'number' ? body.maxMessages : 25;
      const result = await syncSalesImapReplies(maxMessages, hasCustomImap ? rawCustom : undefined);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to sync IMAP replies.';
      const status = /not configured|invalid|private|blocked|not allowed/i.test(message)
        ? 400
        : formatAgentApiError(err).status;
      console.error('[Sales Mail IMAP Sync Error]', message);
      res.status(status).json({ error: message });
    }
  });

  // Live Mail Connection Tester (Brevo API, Resend API, Zoho .in/.com/.eu SMTP & IMAP, or Custom SMTP/IMAP)
  app.post('/api/sales/mail/test-connection', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const useServerEnv = body.useServerEnv === true;
      const rawCustom =
        body.customTransport && typeof body.customTransport === 'object'
          ? (body.customTransport as CustomMailTransportOverride)
          : undefined;

      if (useServerEnv && !(await enforceSalesOutboundAccess(req, res))) return;
      if (!useServerEnv && !rawCustom) {
        res.status(400).json({
          error: 'Provide mail credentials to test or enable server environment testing.',
        });
        return;
      }

      const result = await testSalesMailConnection({
        useServerEnv,
        customTransport: rawCustom,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to test mail connection.';
      const isClientErr = /valid public|not allowed|private|blocked|resolve dns|invalid|spaces/i.test(
        message,
      );
      res.status(isClientErr ? 400 : 500).json({ error: message });
    }
  });

  // Real-Time Brevo Inbound Parsing Webhook (pushes incoming replies to Agent Kova instantly)
  app.post('/api/sales/mail/inbound/brevo', async (req, res) => {
    const secret = (process.env.BREVO_INBOUND_SECRET ?? '').trim();
    if (!secret) {
      res.status(503).json({
        error:
          'Brevo inbound webhook is not configured yet. Add BREVO_INBOUND_SECRET in Vercel / Settings > Secrets.',
      });
      return;
    }

    const headerToken =
      typeof req.headers['x-brevo-inbound-secret'] === 'string'
        ? req.headers['x-brevo-inbound-secret'].trim()
        : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const bearerToken = extractBearerToken(req.headers.authorization) ?? '';
    const provided = headerToken || queryToken || bearerToken;

    let authorized = false;
    if (provided) {
      const a = Buffer.from(provided, 'utf8');
      const b = Buffer.from(secret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authorized = true;
      }
    }

    if (!authorized) {
      res.status(401).json({ error: 'Invalid Brevo inbound webhook secret.' });
      return;
    }

    try {
      const recorded = recordBrevoInboundMessages(req.body);
      let autoCycleSummary: Record<string, unknown> | undefined;
      if (
        recorded.accepted > 0 &&
        (process.env.AUTONOMOUS_AUTO_REPLY ?? '').trim().toLowerCase() === 'true'
      ) {
        const envConfig = buildEnvAutopilotConfig();
        const cycle = await runAutonomousSalesCycle({
          config: {
            mode: 'full_autopilot',
            platformName: envConfig.platformName,
            platformUrl: envConfig.platformUrl,
            senderName: envConfig.senderName,
            senderRole: envConfig.senderRole,
            bookingLink: envConfig.bookingLink,
            valueProposition: envConfig.valueProposition,
            enableAutoFollowUps: false,
          },
          allowServerLiveSend: true,
        });
        autoCycleSummary = cycle.summary;
      }
      res.json({
        ok: true,
        accepted: recorded.accepted,
        queueSize: recorded.queueSize,
        autoCycleSummary,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to process Brevo inbound payload.';
      console.error('[Brevo Inbound Webhook Error]', message);
      res.status(500).json({ error: message });
    }
  });

  // Autonomous Closed-Loop Sales Agent (Receive Replies -> Extract D2C Deals -> Suppress Opt-Outs -> Auto-Reply & Follow-Up)
  app.get('/api/sales/autonomous/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    if (!access.allowed) {
      res.json({
        mailConfigured: false,
        mailProvider: 'none',
        mailProviderLabel: 'Not configured (connect Gmail or your own Brevo/Zoho credentials)',
        fromAddress: null,
        imapConfigured: false,
        imapHostLabel: null,
        brevoWebhookSecretConfigured: false,
        brevoInboundQueuedCount: 0,
        autoReplyEnvEnabled: false,
        recommendedStack: 'Brevo API (300/day free send) + Zoho Mail IMAP (custom-domain receive)',
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...getAutonomousLoopStatus(),
      callerAuthorized: true,
    });
  });

  app.post('/api/sales/autonomous/cycle', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const simulationMode = body.simulationMode === true;
      const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
      const rawCustom =
        body.customTransport && typeof body.customTransport === 'object'
          ? (body.customTransport as CustomMailTransportOverride)
          : undefined;

      const cycle = await runAutonomousSalesCycle({
        config:
          body.config && typeof body.config === 'object'
            ? (body.config as Record<string, unknown>)
            : undefined,
        leads: Array.isArray(body.leads) ? (body.leads as never[]) : [],
        suppressedEmails: Array.isArray(body.suppressedEmails)
          ? body.suppressedEmails.filter((x): x is string => typeof x === 'string')
          : [],
        processedMessageIds: Array.isArray(body.processedMessageIds)
          ? body.processedMessageIds.filter((x): x is string => typeof x === 'string')
          : [],
        gmailMessages: Array.isArray(body.gmailMessages) ? (body.gmailMessages as never[]) : [],
        simulationMode,
        allowServerLiveSend: access.allowed,
        customTransport: rawCustom,
      });

      res.json({ ok: true, cycle });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autonomous sales cycle failed.';
      const isClientErr = /valid public|not allowed|private|blocked|invalid/i.test(message);
      console.error('[Autonomous Sales Cycle Error]', message);
      res.status(isClientErr ? 400 : 500).json({ error: message });
    }
  });

  const handleAutonomousCron = async (req: express.Request, res: express.Response) => {
    const bearer = extractBearerToken(req.headers.authorization);
    const cronSecret = (process.env.CRON_SECRET ?? '').trim();

    let authorizedByCronSecret = false;
    if (cronSecret && bearer) {
      const a = Buffer.from(bearer, 'utf8');
      const b = Buffer.from(cronSecret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authorizedByCronSecret = true;
      }
    }

    if (!authorizedByCronSecret) {
      const access = await checkSalesOutboundAccess(bearer);
      if (!access.allowed) {
        res.status(401).json({
          error:
            'Unauthorized autonomous cron trigger. Set CRON_SECRET or authenticate as an approved owner.',
        });
        return;
      }
    }

    try {
      const envConfig = buildEnvAutopilotConfig();
      const autoReply =
        req.query.mode === 'full_autopilot' ||
        (process.env.AUTONOMOUS_AUTO_REPLY ?? '').trim().toLowerCase() === 'true';
      const cycle = await runAutonomousSalesCycle({
        config: {
          mode: autoReply ? 'full_autopilot' : 'auto_draft',
          platformName: envConfig.platformName,
          platformUrl: envConfig.platformUrl,
          senderName: envConfig.senderName,
          senderRole: envConfig.senderRole,
          bookingLink: envConfig.bookingLink,
          valueProposition: envConfig.valueProposition,
        },
        allowServerLiveSend: true,
      });
      res.json({ ok: true, cycle });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autonomous cron failed.';
      console.error('[Autonomous Sales Cron Error]', message);
      res.status(500).json({ error: message });
    }
  };

  app.get('/api/sales/autonomous/cron', handleAutonomousCron);
  app.post('/api/sales/autonomous/cron', handleAutonomousCron);

  // Daily Seller Partnership Autopilot (Cross-industry seller outreach + Vercel Cron)
  app.get('/api/sales/autopilot/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    if (!access.allowed) {
      res.json({
        cronEnabled: false,
        cronSecretConfigured: false,
        mailConfigured: false,
        mailProviderLabel: 'Not configured',
        mailFromAddress: null,
        scheduleLabel: 'Daily 9:30 AM IST (04:00 UTC)',
        platformName: '',
        platformUrl: '',
        dailyLimit: 5,
        testingLockActive: access.testingLockActive,
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...getAutopilotCronStatus(),
      testingLockActive: access.testingLockActive,
      callerAuthorized: true,
    });
  });

  app.post('/api/sales/autopilot/run', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const isDryRun = body.dryRun === true;
      if (!isDryRun && !(await enforceSalesOutboundAccess(req, res))) return;
      const rawPreSellers = Array.isArray(body.preDiscoveredSellers)
        ? body.preDiscoveredSellers
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice(0, 20)
            .map((item) => ({
              companyName: typeof item.companyName === 'string' ? item.companyName : '',
              websiteUrl: typeof item.websiteUrl === 'string' ? item.websiteUrl : '',
              category: typeof item.category === 'string' ? item.category : undefined,
              marketplaceSignal:
                typeof item.marketplaceSignal === 'string' ? item.marketplaceSignal : undefined,
              contactEmail:
                typeof item.contactEmail === 'string' ? item.contactEmail : undefined,
              contactPageUrl:
                typeof item.contactPageUrl === 'string' ? item.contactPageUrl : undefined,
            }))
        : undefined;
      const run = await runDailySellerAutopilotBatch({
        config:
          body.config && typeof body.config === 'object'
            ? (body.config as Record<string, unknown>)
            : undefined,
        dryRun: body.dryRun === true,
        categoryOverride:
          typeof body.categoryOverride === 'string' ? body.categoryOverride : undefined,
        alreadyContactedEmails: Array.isArray(body.alreadyContactedEmails)
          ? body.alreadyContactedEmails.filter((x): x is string => typeof x === 'string')
          : [],
        alreadyContactedDomains: Array.isArray(body.alreadyContactedDomains)
          ? body.alreadyContactedDomains.filter((x): x is string => typeof x === 'string')
          : [],
        preDiscoveredSellers: rawPreSellers,
        skipAiDrafts: body.skipAiDrafts === true,
      });
      res.json({ ok: true, run });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Autopilot batch failed.';
      const isClientError = /no outbound email provider|not configured/i.test(message);
      const isTimeout = /exceeded \d+s limit/i.test(message);
      const status = isClientError ? 400 : isTimeout ? 503 : formatAgentApiError(err).status;
      console.error('[Sales Autopilot Run Error]', message);
      res.status(status).json({ error: message });
    }
  });

  const handleAutopilotCron = async (req: express.Request, res: express.Response) => {
    const bearer = extractBearerToken(req.headers.authorization);
    const cronSecret = (process.env.CRON_SECRET ?? '').trim();

    let authorizedByCronSecret = false;
    if (cronSecret && bearer) {
      const a = Buffer.from(bearer, 'utf8');
      const b = Buffer.from(cronSecret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authorizedByCronSecret = true;
      }
    }

    if (!authorizedByCronSecret) {
      const access = await checkSalesOutboundAccess(bearer);
      if (!access.allowed) {
        res.status(401).json({
          error:
            'Unauthorized cron trigger. Set CRON_SECRET in Vercel Environment Variables or authenticate as an approved owner.',
        });
        return;
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const force = req.query.force === 'true' || body.force === true;
    const dryRun = req.query.dryRun === 'true' || body.dryRun === true;
    const cronStatus = getAutopilotCronStatus();

    if (!cronStatus.cronEnabled && !force) {
      res.json({
        ok: true,
        skipped: true,
        reason: 'AUTOPILOT_ENABLED is not set to "true". Set AUTOPILOT_ENABLED=true in Vercel Environment Variables to activate unattended daily sends.',
        status: cronStatus,
      });
      return;
    }

    try {
      const envConfig = buildEnvAutopilotConfig();
      const run = await runDailySellerAutopilotBatch({
        config: envConfig,
        dryRun,
      });
      let autonomousCycle: Awaited<ReturnType<typeof runAutonomousSalesCycle>> | undefined;
      const autoStatus = getAutonomousLoopStatus();
      if (!dryRun && (autoStatus.imapConfigured || autoStatus.brevoInboundQueuedCount > 0)) {
        autonomousCycle = await runAutonomousSalesCycle({
          config: {
            mode: autoStatus.autoReplyEnvEnabled ? 'full_autopilot' : 'auto_draft',
            platformName: envConfig.platformName,
            platformUrl: envConfig.platformUrl,
            senderName: envConfig.senderName,
            senderRole: envConfig.senderRole,
            bookingLink: envConfig.bookingLink,
            valueProposition: envConfig.valueProposition,
          },
          allowServerLiveSend: true,
        });
      }
      res.json({ ok: true, skipped: false, run, autonomousCycle });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Scheduled autopilot run failed.';
      const status = /no outbound email provider/i.test(message)
        ? 400
        : formatAgentApiError(err).status;
      console.error('[Sales Autopilot Cron Error]', message);
      res.status(status).json({ error: message });
    }
  };

  app.get('/api/sales/autopilot/cron', handleAutopilotCron);
  app.post('/api/sales/autopilot/cron', handleAutopilotCron);

  // Complete Market, Product, Brand & Multi-Email Research Tool (read-only research + website crawl, open to all public users)
  app.post('/api/sales/research/complete', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawPreCompanies = Array.isArray(body.preDiscoveredCompanies)
        ? body.preDiscoveredCompanies
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .slice(0, 20)
            .map((item) => ({
              companyName: typeof item.companyName === 'string' ? item.companyName : '',
              websiteUrl: typeof item.websiteUrl === 'string' ? item.websiteUrl : '',
              category: typeof item.category === 'string' ? item.category : undefined,
              heroProducts: Array.isArray(item.heroProducts)
                ? item.heroProducts.filter((p): p is string => typeof p === 'string')
                : undefined,
              marketplacePresence:
                typeof item.marketplacePresence === 'string' ? item.marketplacePresence : undefined,
              whyTarget: typeof item.whyTarget === 'string' ? item.whyTarget : undefined,
              idealContactRole:
                typeof item.idealContactRole === 'string' ? item.idealContactRole : undefined,
              partnershipAngle:
                typeof item.partnershipAngle === 'string' ? item.partnershipAngle : undefined,
              searchEmails: Array.isArray(item.searchEmails)
                ? item.searchEmails.filter((e): e is string => typeof e === 'string')
                : undefined,
              contactPageUrl:
                typeof item.contactPageUrl === 'string' ? item.contactPageUrl : undefined,
            }))
        : undefined;

      const report = await runCompleteSellerResearch({
        platformName: typeof body.platformName === 'string' ? body.platformName : undefined,
        platformUrl: typeof body.platformUrl === 'string' ? body.platformUrl : undefined,
        senderName: typeof body.senderName === 'string' ? body.senderName : undefined,
        senderRole: typeof body.senderRole === 'string' ? body.senderRole : undefined,
        valueProposition:
          typeof body.valueProposition === 'string' ? body.valueProposition : undefined,
        partnershipOffer:
          typeof body.partnershipOffer === 'string' ? body.partnershipOffer : undefined,
        nicheQuery: typeof body.nicheQuery === 'string' ? body.nicheQuery : undefined,
        geography: typeof body.geography === 'string' ? body.geography : undefined,
        targetCount: typeof body.targetCount === 'number' ? body.targetCount : undefined,
        excludeDomains: Array.isArray(body.excludeDomains)
          ? body.excludeDomains.filter((d): d is string => typeof d === 'string')
          : [],
        preDiscoveredCompanies: rawPreCompanies,
        executiveSummaryOverride:
          typeof body.executiveSummaryOverride === 'string'
            ? body.executiveSummaryOverride
            : undefined,
        productOpportunitiesOverride: Array.isArray(body.productOpportunitiesOverride)
          ? (body.productOpportunitiesOverride.slice(0, 6) as Array<{
              id: string;
              categoryName: string;
              whyItSellsWell: string;
              typicalPriceRangeInr: string;
              dealConversionPotential: 'very_high' | 'high' | 'medium';
              idealSellerProfile: string;
              exampleProducts: string[];
              searchFocusQuery: string;
            }>)
          : undefined,
        skipAiDrafts: body.skipAiDrafts === true,
      });
      res.json({ ok: true, report });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isTimeout = /exceeded \d+s limit/i.test(message);
      const formatted = formatAgentApiError(err);
      console.error('[Sales Complete Research Error]', message);
      res.status(isTimeout ? 503 : formatted.status).json({ error: isTimeout ? message : formatted.message });
    }
  });

  // Firecrawl-Style Deep Website-to-Markdown Crawler (SSRF + DNS protected, parallel subpage scan)
  app.post('/api/sales/firecrawl', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { url?: unknown; includeSubpages?: unknown };
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Provide a public https:// website URL to crawl.' });
        return;
      }

      const safeHomeUrl = await assertDnsPublicWebsiteUrl(rawUrl);
      const origin = new URL(safeHomeUrl).origin;
      const includeSubpages = body.includeSubpages !== false;

      const fetchHtmlBounded = async (targetUrl: string, timeoutMs: number): Promise<string | null> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const verifiedUrl = await assertDnsPublicWebsiteUrl(targetUrl);
          const upstream = await fetch(verifiedUrl, {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            },
          });
          clearTimeout(timer);
          if (!upstream.ok) return null;
          const ct = (upstream.headers.get('content-type') || '').toLowerCase();
          if (ct && !ct.includes('html') && !ct.includes('text')) return null;
          const txt = await upstream.text();
          return txt.slice(0, 600_000);
        } catch {
          clearTimeout(timer);
          return null;
        }
      };

      const homeHtml = await fetchHtmlBounded(safeHomeUrl, 5500);
      if (!homeHtml) {
        res.status(502).json({ error: `Could not fetch readable HTML from ${safeHomeUrl}.` });
        return;
      }

      const homeParsed = convertHtmlToCleanMarkdown(homeHtml, safeHomeUrl);
      const pagesCrawled = [safeHomeUrl];
      const combinedMarkdownParts = [homeParsed.markdown];
      const allHeadings = new Set<string>(homeParsed.headings);
      const allPricing = new Set<string>(homeParsed.pricingSignals);
      const allContacts = new Set<string>(homeParsed.contactLinks);

      if (includeSubpages) {
        const subPaths = ['/about', '/pricing', '/pages/contact-us', '/contact'];
        const subResults = await Promise.all(
          subPaths.map(async (p) => {
            const subUrl = `${origin}${p}`;
            if (subUrl === safeHomeUrl) return null;
            const html = await fetchHtmlBounded(subUrl, 3200);
            if (!html) return null;
            return { subUrl, parsed: convertHtmlToCleanMarkdown(html, subUrl) };
          }),
        );
        for (const item of subResults) {
          if (!item || item.parsed.wordCount < 25) continue;
          pagesCrawled.push(item.subUrl);
          combinedMarkdownParts.push(`\n---\n${item.parsed.markdown.slice(0, 3500)}`);
          for (const h of item.parsed.headings) allHeadings.add(h);
          for (const pr of item.parsed.pricingSignals) allPricing.add(pr);
          for (const c of item.parsed.contactLinks) allContacts.add(c);
        }
      }

      const fullMarkdown = combinedMarkdownParts.join('\n').slice(0, 16_000);
      res.json({
        url: safeHomeUrl,
        title: homeParsed.title,
        markdown: fullMarkdown,
        wordCount: fullMarkdown.split(/\s+/).filter(Boolean).length,
        headings: Array.from(allHeadings).slice(0, 24),
        pricingSignals: Array.from(allPricing).slice(0, 14),
        contactLinks: Array.from(allContacts).slice(0, 20),
        pagesCrawled,
        crawledAt: new Date().toISOString(),
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Activepieces / Slack / Twenty Outbound Sales Webhook Dispatcher (DNS SSRF-hardened)
  app.post('/api/sales/webhook-fire', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        targetUrl?: unknown;
        event?: unknown;
        payload?: unknown;
      };
      const rawTarget = typeof body.targetUrl === 'string' ? body.targetUrl.trim() : '';
      if (!rawTarget || !rawTarget.startsWith('https://')) {
        res.status(400).json({ error: 'Provide a valid public https:// webhook URL (e.g. Activepieces, Slack, Zapier, or Make).' });
        return;
      }
      const verifiedUrl = await assertDnsPublicWebsiteUrl(rawTarget);
      const eventName = typeof body.event === 'string' ? body.event.slice(0, 64) : 'sales.event';
      const envelope = {
        source: 'kova-sales-os',
        event: eventName,
        timestamp: new Date().toISOString(),
        data: body.payload && typeof body.payload === 'object' ? body.payload : {},
      };

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(verifiedUrl, {
          method: 'POST',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'KovaSalesWebhook/1.0',
          },
          body: JSON.stringify(envelope),
        });
        clearTimeout(timer);
        const snippet = (await upstream.text().catch(() => '')).slice(0, 240);
        res.json({
          ok: upstream.ok,
          status: upstream.status,
          statusText: upstream.statusText || (upstream.ok ? 'OK' : 'Error'),
          responseSnippet: snippet,
        });
      } catch (fetchErr) {
        clearTimeout(timer);
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Webhook delivery failed.';
        res.status(502).json({ error: msg });
      }
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // BharatBazaro Live Affiliate Site Conversion Auditor (DNS SSRF-hardened)
  app.post('/api/sales/bharatbazaro-audit', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { url?: unknown; expectedTag?: unknown };
      const rawUrl = typeof body.url === 'string' && body.url.trim() ? body.url.trim() : 'https://bharatbazaro.com';
      const expectedTag =
        typeof body.expectedTag === 'string' && body.expectedTag.trim()
          ? body.expectedTag.trim().slice(0, 64)
          : 'dammaiprasad-21';

      const checked = validatePublicWebsiteUrl(rawUrl);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error || 'Provide a valid public https:// website URL.' });
        return;
      }
      const verifiedUrl = await assertDnsPublicWebsiteUrl(checked.url);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const upstream = await fetch(verifiedUrl, {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (compatible; KovaConversionAuditor/1.0; +https://agentkova.com)',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          },
        });
        clearTimeout(timer);
        const rawHtml = (await upstream.text()).slice(0, 450_000);
        const report = analyzeLiveSiteConversionHtml({
          html: rawHtml,
          url: upstream.url || verifiedUrl,
          httpStatus: upstream.status,
          expectedTag,
        });
        res.json(report);
      } catch (fetchErr) {
        clearTimeout(timer);
        const msg = fetchErr instanceof Error ? fetchErr.message : 'Unable to reach website for live audit.';
        res.status(502).json({ error: msg });
      }
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Live Sub-₹999 Amazon India Impulse Deal Finder (Gemini + Google Search Grounding)
  app.post('/api/sales/impulse-deals', async (req, res) => {
    try {
      assertWithinBudget();
      const body = (req.body ?? {}) as {
        category?: unknown;
        associateTag?: unknown;
        maxPriceInr?: unknown;
      };
      const allowedCategories: ImpulseCategory[] = [
        'chargers_cables',
        'earbuds_audio',
        'kitchen_home',
        'grooming_fitness',
        'daily_essentials',
      ];
      const category: ImpulseCategory =
        typeof body.category === 'string' && allowedCategories.includes(body.category as ImpulseCategory)
          ? (body.category as ImpulseCategory)
          : 'chargers_cables';
      const associateTag =
        typeof body.associateTag === 'string' && body.associateTag.trim()
          ? body.associateTag.trim().slice(0, 64)
          : 'dammaiprasad-21';
      const maxPriceInr =
        typeof body.maxPriceInr === 'number' && Number.isFinite(body.maxPriceInr)
          ? Math.min(Math.max(Math.round(body.maxPriceInr), 199), 1999)
          : 999;

      const categoryPromptMap: Record<ImpulseCategory, string> = {
        chargers_cables: '20W/33W fast chargers, braided USB-C cables, mobile stands, OTG adapters from Portronics, Ambrane, Boat, Stuffcool',
        earbuds_audio: 'TWS earbuds, neckbands, mini Bluetooth speakers from boAt, pTron, Boult, Noise, Hammer, Mivi',
        kitchen_home: 'stainless steel insulated water bottles, vegetable choppers, kitchen organizers, LED lamps, microfibre towels',
        grooming_fitness: 'USB beard trimmers, resistance bands, jump ropes, electric toothbrushes, gym shakers from Lifelong, Philips, Boldfit',
        daily_essentials: 'everyday Amazon India bestseller impulse buys (organizers, laptop stands, power strips, travel pouches)',
      };

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: PRIMARY_FREE_MODEL,
        contents: [
          `Find 5 real, popular, high-converting Amazon.in products in India priced under ₹${maxPriceInr} in this category: ${categoryPromptMap[category]}.`,
          `Return ONLY valid JSON array (no markdown fences) of 5 objects with keys:`,
          `- "title": exact concise Indian product name`,
          `- "asinOrUrl": real Amazon.in /dp/ASIN URL if found in search results, otherwise a clean Amazon.in search query string for that exact product`,
          `- "priceInr": realistic current selling price integer in INR (<= ${maxPriceInr})`,
          `- "mrpInr": realistic MRP integer in INR (> priceInr)`,
          `- "hookNote": 1 short sentence explaining why Indian shoppers buy this impulsively`,
        ].join('\n'),
        config: {
          tools: [{ googleSearch: {} }],
          temperature: 0.3,
          maxOutputTokens: 1400,
        },
      });

      const usage = extractUsageMetadata(response);
      recordGeminiUsage({
        model: PRIMARY_FREE_MODEL,
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
      });

      const rawText = (response.text ?? '').trim();
      const jsonMatch = rawText.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        res.status(502).json({ error: 'Could not parse structured deals from live search. Please try again.' });
        return;
      }

      const parsed = JSON.parse(jsonMatch[0]) as Array<{
        title?: unknown;
        asinOrUrl?: unknown;
        priceInr?: unknown;
        mrpInr?: unknown;
        hookNote?: unknown;
      }>;

      const now = new Date().toISOString();
      const deals: ImpulseDealItem[] = parsed
        .slice(0, 6)
        .filter((item) => typeof item.title === 'string' && item.title.trim().length > 3)
        .map((item, idx) => {
          const title = String(item.title).trim().slice(0, 140);
          const rawTarget =
            typeof item.asinOrUrl === 'string' && item.asinOrUrl.trim()
              ? item.asinOrUrl.trim()
              : title;
          const built = buildTrackedAmazonUrl({
            asinOrUrl: rawTarget,
            associateTag,
            subtag: `bb-${category}`,
          });
          const priceInr = Math.max(99, Math.min(maxPriceInr, Math.round(Number(item.priceInr) || 499)));
          const mrpInr = Math.max(priceInr + 100, Math.round(Number(item.mrpInr) || priceInr * 2));
          return {
            id: `imp_live_${Date.now().toString(36)}_${idx}`,
            title,
            asin: built.asin || '',
            sourceUrl: rawTarget,
            trackedUrl: built.url,
            category,
            priceInr,
            mrpInr,
            discountPct: computeDiscountPct(priceInr, mrpInr),
            hookNote:
              typeof item.hookNote === 'string' && item.hookNote.trim()
                ? item.hookNote.trim().slice(0, 180)
                : 'Verified everyday impulse product on Amazon India.',
            addedAt: now,
          };
        });

      res.json({ deals, modelUsed: PRIMARY_FREE_MODEL });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Multi-User Daily Growth Automation Status (no PII returned)
  app.get('/api/sales/growth/status', (_req, res) => {
    res.json({ ok: true, status: getGrowthAutomationServerStatus() });
  });

  // Register a verified signed-in user's daily growth profile for server cron runs
  app.post('/api/sales/growth/register', async (req, res) => {
    try {
      const bearer = extractBearerToken(req.headers.authorization);
      const caller = bearer ? await verifyFirebaseIdToken(bearer) : null;
      if (!caller || !caller.emailVerified) {
        res.status(401).json({
          error: 'Sign in with a verified Google account to register your daily automation schedule.',
        });
        return;
      }
      const body = (req.body ?? {}) as { profile?: Partial<GrowthAutomationProfile> };
      if (!body.profile || typeof body.profile !== 'object') {
        res.status(400).json({ error: 'Provide a valid growth automation profile.' });
        return;
      }
      const clean = sanitizeGrowthProfile(
        {
          ...body.profile,
          dailyDigestEmail: caller.email,
        },
        caller.email,
      );
      registerUserGrowthProfileForCron({
        ownerId: caller.uid,
        email: caller.email,
        profile: clean,
      });
      res.json({ ok: true, registered: true, status: getGrowthAutomationServerStatus() });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Run Today's Daily Growth Automation Cycle for ANY User's Website & Niche
  app.post('/api/sales/growth/run-daily', async (req, res) => {
    try {
      const bearer = extractBearerToken(req.headers.authorization);
      const caller = bearer ? await verifyFirebaseIdToken(bearer) : null;
      const body = (req.body ?? {}) as {
        profile?: Partial<GrowthAutomationProfile>;
        trigger?: unknown;
        dryRun?: unknown;
      };
      if (!body.profile || typeof body.profile !== 'object') {
        res.status(400).json({ error: 'Provide a growth automation profile to run.' });
        return;
      }
      const allowedTriggers: GrowthRunTrigger[] = ['manual', 'auto_catchup'];
      const trigger: GrowthRunTrigger =
        typeof body.trigger === 'string' && allowedTriggers.includes(body.trigger as GrowthRunTrigger)
          ? (body.trigger as GrowthRunTrigger)
          : 'manual';

      const authenticatedEmail = caller && caller.emailVerified ? caller.email : null;
      const cleanProfile = sanitizeGrowthProfile(body.profile, authenticatedEmail ?? '');

      // Keep server cron registry fresh for verified signed-in users
      if (caller && caller.emailVerified) {
        registerUserGrowthProfileForCron({
          ownerId: caller.uid,
          email: caller.email,
          profile: {
            ...cleanProfile,
            dailyDigestEmail: caller.email,
          },
        });
      }

      const result = await runDailyGrowthCycleForProfile({
        profile: cleanProfile,
        trigger,
        authenticatedEmail,
        dryRun: body.dryRun === true,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Unattended Multi-User Daily Growth Cron (Vercel Cron daily at 03:00 UTC / 8:30 AM IST)
  const handleGrowthDailyCron = async (req: express.Request, res: express.Response) => {
    const bearer = extractBearerToken(req.headers.authorization);
    const cronSecret = (process.env.CRON_SECRET ?? '').trim();

    let authorizedByCronSecret = false;
    if (cronSecret && bearer) {
      const a = Buffer.from(bearer, 'utf8');
      const b = Buffer.from(cronSecret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authorizedByCronSecret = true;
      }
    }

    if (!authorizedByCronSecret) {
      const access = await checkSalesOutboundAccess(bearer);
      if (!access.allowed) {
        res.status(401).json({
          error:
            'Unauthorized daily growth cron trigger. Configure CRON_SECRET in Vercel Environment Variables or authenticate as an approved owner.',
        });
        return;
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const force = req.query.force === 'true' || body.force === true;
    const dryRun = req.query.dryRun === 'true' || body.dryRun === true;

    try {
      const batch = await runMultiUserGrowthCronBatch({ force, dryRun });
      res.json({ ok: true, ...batch });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  };

  app.get('/api/sales/growth/cron', handleGrowthDailyCron);
  app.post('/api/sales/growth/cron', handleGrowthDailyCron);

  // Loopback-only local LLM proxy for self-hosted/local Kova instances (eliminates CORS friction locally).
  // Strictly disabled on non-loopback hosts to prevent any cloud SSRF surface.
  app.post('/api/local-llm/proxy', async (req, res) => {
    const reqHost = (req.hostname || '').toLowerCase();
    if (reqHost !== 'localhost' && reqHost !== '127.0.0.1' && reqHost !== '::1') {
      res.status(403).json({
        error: 'Local LLM server proxy is only available when running Kova on localhost.',
      });
      return;
    }

    const body = req.body as {
      targetUrl?: unknown;
      method?: unknown;
      payload?: unknown;
      authToken?: unknown;
    };

    const rawTarget = typeof body?.targetUrl === 'string' ? body.targetUrl.trim() : '';
    const method = body?.method === 'POST' ? 'POST' : 'GET';

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(rawTarget);
    } catch {
      res.status(400).json({ error: 'Invalid local targetUrl.' });
      return;
    }

    const targetHost = parsedTarget.hostname.toLowerCase();
    const targetPort = Number(parsedTarget.port || (parsedTarget.protocol === 'https:' ? 443 : 80));
    const allowedPaths = new Set([
      '/api/tags',
      '/api/chat',
      '/v1/models',
      '/v1/chat/completions',
    ]);

    if (
      parsedTarget.protocol !== 'http:' ||
      (targetHost !== 'localhost' && targetHost !== '127.0.0.1') ||
      !Number.isFinite(targetPort) ||
      targetPort < 1024 ||
      !allowedPaths.has(parsedTarget.pathname)
    ) {
      res.status(400).json({
        error: 'Proxy target must be a loopback http://localhost or http://127.0.0.1 LLM API endpoint.',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const headers: Record<string, string> = {};
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
      }
      if (typeof body?.authToken === 'string' && body.authToken.trim()) {
        headers.Authorization = `Bearer ${body.authToken.trim()}`;
      }

      const upstream = await fetch(parsedTarget.toString(), {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(body?.payload ?? {}) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const text = await upstream.text();
      res.status(upstream.status);
      const contentType = upstream.headers.get('content-type') || 'application/json';
      res.setHeader('Content-Type', contentType);
      res.send(text);
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Could not reach local endpoint ${parsedTarget.origin}: ${msg}` });
    }
  });

  // Live Public Website Extractor (Computer-Use Browser / Terminal curl & browse / Agent web_extract)
  app.post('/api/web/extract', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { url?: unknown };
      if (typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json({ error: 'Provide a public https:// URL to inspect.' });
        return;
      }
      const extracted = await extractPublicWebpage(body.url);
      res.json(extracted);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Dify-Inspired Workflow Studio: Single Cloud LLM Node / Prompt IDE Runner
  const runCloudWorkflowLlmStep = async (params: {
    systemPrompt?: string;
    userPrompt: string;
    temperature?: number;
    maxTokens?: number;
  }) => {
    assertWithinBudget();
    const ai = getGeminiClient();
    const startedAt = Date.now();
    const response = await ai.models.generateContent({
      model: PRIMARY_FREE_MODEL,
      contents: params.userPrompt.trim().slice(0, 18_000),
      config: {
        systemInstruction: params.systemPrompt?.trim().slice(0, 4_000) || undefined,
        temperature:
          typeof params.temperature === 'number' && Number.isFinite(params.temperature)
            ? Math.min(Math.max(params.temperature, 0), 1.5)
            : 0.35,
        maxOutputTokens:
          typeof params.maxTokens === 'number' && Number.isFinite(params.maxTokens)
            ? Math.min(Math.max(Math.round(params.maxTokens), 64), 2048)
            : 900,
      },
    });
    const text = (response.text ?? '').trim();
    const usage = extractUsageMetadata(response);
    const promptTokens =
      usage.promptTokens > 0
        ? usage.promptTokens
        : estimateTextTokens(`${params.systemPrompt ?? ''}\n${params.userPrompt}`);
    const outputTokens =
      usage.outputTokens > 0 ? usage.outputTokens : estimateTextTokens(text);
    recordGeminiUsage({ model: PRIMARY_FREE_MODEL, promptTokens, outputTokens });

    return {
      text: text || '(Model returned an empty response.)',
      promptTokens,
      outputTokens,
      durationMs: Date.now() - startedAt,
      engineLabel: `Gemini Cloud · ${PRIMARY_FREE_MODEL}`,
    };
  };

  app.post('/api/workflows/llm-step', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        systemPrompt?: unknown;
        userPrompt?: unknown;
        temperature?: unknown;
        maxTokens?: unknown;
      };
      const userPrompt = typeof body.userPrompt === 'string' ? body.userPrompt.trim() : '';
      if (!userPrompt) {
        res.status(400).json({ error: 'userPrompt is required for LLM step execution.' });
        return;
      }
      const out = await runCloudWorkflowLlmStep({
        systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : undefined,
        userPrompt,
        temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
        maxTokens: typeof body.maxTokens === 'number' ? body.maxTokens : undefined,
      });
      res.json(out);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Dify-Inspired Workflow Studio: SSRF-Safe Public URL Fetcher (HTTP node + Knowledge Base URL import)
  app.post('/api/workflows/fetch-url', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { url?: unknown; maxChars?: unknown };
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Provide a public https:// URL.' });
        return;
      }
      const checked = validatePublicWebsiteUrl(rawUrl);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error || 'Invalid or blocked URL.' });
        return;
      }
      const extracted = await extractPublicWebpage(checked.url);
      const maxChars =
        typeof body.maxChars === 'number' && Number.isFinite(body.maxChars)
          ? Math.min(Math.max(Math.round(body.maxChars), 300), 16_000)
          : 6000;
      const combinedText = [
        extracted.title ? `Title: ${extracted.title}` : '',
        extracted.description ? `Summary: ${extracted.description}` : '',
        extracted.textContent || '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, maxChars);

      res.json({
        url: extracted.url,
        title: extracted.title || extracted.url,
        text: combinedText,
        status: extracted.statusCode ?? 200,
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Dify-Inspired Workflow Studio: Headless BaaS REST API Endpoint (`POST /api/workflows/run`)
  app.post('/api/workflows/run', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        workflow?: unknown;
        inputs?: unknown;
        datasets?: unknown;
      };
      if (!body.workflow || typeof body.workflow !== 'object') {
        res.status(400).json({ error: 'Provide a valid workflow definition object.' });
        return;
      }

      const validated = parseWorkflowDsl(JSON.stringify({ workflow: body.workflow }));
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const workflow: WorkflowDefinition = validated.workflow;

      const inputs: Record<string, string> = {};
      if (body.inputs && typeof body.inputs === 'object') {
        for (const [k, v] of Object.entries(body.inputs as Record<string, unknown>)) {
          inputs[String(k).slice(0, 64)] = String(v ?? '').slice(0, 8000);
        }
      }

      const datasets = Array.isArray(body.datasets)
        ? (body.datasets.slice(0, 5) as KnowledgeDataset[])
        : [];

      const trace = await executeWorkflowGraph({
        workflow,
        inputs,
        datasets,
        handlers: {
          runLlmStep: async ({ systemPrompt, userPrompt, temperature, maxTokens }) =>
            runCloudWorkflowLlmStep({ systemPrompt, userPrompt, temperature, maxTokens }),
          fetchUrlStep: async ({ url, maxChars }) => {
            const checked = validatePublicWebsiteUrl(url);
            if (!checked.ok) {
              throw new Error(checked.error || 'Blocked or invalid URL');
            }
            const extracted = await extractPublicWebpage(checked.url);
            return {
              url: extracted.url,
              title: extracted.title || extracted.url,
              text: [extracted.title, extracted.description, extracted.textContent]
                .filter(Boolean)
                .join('\n\n')
                .slice(0, maxChars),
              status: extracted.statusCode ?? 200,
            };
          },
        },
      });

      res.json({ ok: trace.status === 'completed', trace });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Creative Studio: Free-Tier Voice Synthesis (TTS)
  app.post('/api/creative/tts', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { text?: unknown; voiceName?: unknown; style?: unknown };
      if (typeof body.text !== 'string' || !body.text.trim()) {
        res.status(400).json({ error: 'Enter text to synthesize into speech.' });
        return;
      }
      const result = await generateSpeechTts({
        text: body.text,
        voiceName: typeof body.voiceName === 'string' ? (body.voiceName as never) : undefined,
        style: typeof body.style === 'string' ? body.style : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Creative Studio: Dual-Speaker Podcast Dialogue Synthesis
  app.post('/api/creative/podcast', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        script?: unknown;
        hostVoice?: unknown;
        guestVoice?: unknown;
        hostStyle?: unknown;
        guestStyle?: unknown;
      };
      if (typeof body.script !== 'string' || !body.script.trim()) {
        res.status(400).json({ error: 'Enter a dialogue script for podcast synthesis.' });
        return;
      }
      const result = await generatePodcastDialogueTts({
        script: body.script,
        hostVoice: typeof body.hostVoice === 'string' ? (body.hostVoice as never) : undefined,
        guestVoice: typeof body.guestVoice === 'string' ? (body.guestVoice as never) : undefined,
        hostStyle: typeof body.hostStyle === 'string' ? body.hostStyle : undefined,
        guestStyle: typeof body.guestStyle === 'string' ? body.guestStyle : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Creative Studio: SVG Vector Artwork / Diagram Generation
  app.post('/api/creative/svg', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { prompt?: unknown; style?: unknown; aspect?: unknown };
      if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'Describe the artwork or diagram to generate.' });
        return;
      }
      const result = await generateSvgArtwork({
        prompt: body.prompt,
        style: typeof body.style === 'string' ? (body.style as never) : undefined,
        aspect: typeof body.aspect === 'string' ? (body.aspect as never) : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Creative Studio: Audio Transcription (gemini-3.5-transcribe)
  app.post('/api/creative/transcribe', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { audioBase64?: unknown; mimeType?: unknown; prompt?: unknown };
      if (typeof body.audioBase64 !== 'string' || !body.audioBase64.trim()) {
        res.status(400).json({ error: 'Upload an audio file to transcribe.' });
        return;
      }
      const result = await transcribeUploadedAudio({
        audioBase64: body.audioBase64,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'audio/mp3',
        prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
      });
      res.json(result);
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Server-side Secrets & Any-API Integration Hub (owner-authenticated, never exposes raw API keys)
  app.get('/api/secrets/status', async (req, res) => {
    const access = await checkSalesOutboundAccess(extractBearerToken(req.headers.authorization));
    if (!access.allowed) {
      res.json({
        secrets: KNOWN_SECRET_PROVIDERS.map((p) => ({ ...p, configured: false })),
        configuredCount: 0,
        customBaseUrlConfigured: false,
        ownerOnlyLocked: true,
        callerAuthorized: false,
      });
      return;
    }
    res.json({
      ...getServerSecretsStatus(),
      ownerOnlyLocked: false,
      callerAuthorized: true,
    });
  });

  app.post('/api/integrations/proxy', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    try {
      const body = (req.body ?? {}) as {
        url?: unknown;
        method?: unknown;
        secretEnvVar?: unknown;
        authMode?: unknown;
        customHeaderName?: unknown;
        queryParamName?: unknown;
        headers?: unknown;
        body?: unknown;
      };
      if (typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json({ error: 'Provide a public https:// endpoint URL.' });
        return;
      }
      recordSecurityAuditEvent({
        event: 'integration_proxy_call',
        outcome: 'allowed',
        route: '/api/integrations/proxy',
        actorHint: typeof body.secretEnvVar === 'string' ? body.secretEnvVar.slice(0, 32) : 'public',
      });
      const result = await executeExternalApiProxy({
        url: body.url,
        method: typeof body.method === 'string' ? (body.method.toUpperCase() as never) : 'GET',
        secretEnvVar: typeof body.secretEnvVar === 'string' ? body.secretEnvVar : undefined,
        authMode: typeof body.authMode === 'string' ? (body.authMode as never) : undefined,
        customHeaderName:
          typeof body.customHeaderName === 'string' ? body.customHeaderName : undefined,
        queryParamName: typeof body.queryParamName === 'string' ? body.queryParamName : undefined,
        headers:
          body.headers && typeof body.headers === 'object'
            ? (body.headers as Record<string, string>)
            : undefined,
        body: body.body,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External API proxy request failed.';
      const isClientError =
        msg.includes('https://') ||
        msg.includes('blocked') ||
        msg.includes('Security block') ||
        msg.includes('pinned') ||
        msg.includes('not permitted') ||
        msg.includes('not configured') ||
        msg.includes('not allowed') ||
        msg.includes('restricted to') ||
        msg.includes('Invalid API URL') ||
        msg.includes('Provide a valid');
      res.status(isClientError ? 400 : 502).json({ error: msg });
    }
  });

  app.post('/api/integrations/llm', async (req, res) => {
    if (!(await enforceSalesOutboundAccess(req, res))) return;
    try {
      const body = (req.body ?? {}) as {
        secretEnvVar?: unknown;
        model?: unknown;
        prompt?: unknown;
        systemPrompt?: unknown;
      };
      if (typeof body.secretEnvVar !== 'string' || !body.secretEnvVar.trim()) {
        res.status(400).json({ error: 'Select a configured LLM secret variable (e.g. OPENAI_API_KEY).' });
        return;
      }
      if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
        res.status(400).json({ error: 'Enter a prompt to run against the external API.' });
        return;
      }
      recordSecurityAuditEvent({
        event: 'integration_llm_call',
        outcome: 'allowed',
        route: '/api/integrations/llm',
        actorHint: body.secretEnvVar.slice(0, 32),
      });
      const result = await invokeExternalCloudLlm({
        secretEnvVar: body.secretEnvVar,
        model: typeof body.model === 'string' ? body.model : undefined,
        prompt: body.prompt,
        systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External LLM call failed.';
      const isClientError =
        msg.includes('Unsupported') ||
        msg.includes('not configured') ||
        msg.includes('Provide a') ||
        msg.includes('CUSTOM_API_BASE_URL');
      res.status(isClientError ? 400 : 502).json({ error: msg });
    }
  });

  // Hugging Face Inference Router, NVIDIA NIM, OpenRouter Free & Groq Cloud Open-Weights Routes
  app.get('/api/cloud-llm/status', (_req, res) => {
    res.json(getCloudOpenStatusPayload());
  });

  app.post('/api/cloud-llm/models', async (req, res) => {
    await handleCloudOpenModelsRoute(req, res);
  });

  app.post('/api/cloud-llm/chat', async (req, res) => {
    await handleCloudOpenChatOrStreamRoute(req, res, false);
  });

  app.post('/api/cloud-llm/stream', async (req, res) => {
    await handleCloudOpenChatOrStreamRoute(req, res, true);
  });

  // Free Resumable Run Enqueue + SSE Stream (Last-Event-ID replay) + Supervised Approval Resume
  const executeManagedRunWorker = async (runId: string) => {
    const record = getManagedRun(runId);
    if (!record) return;
    const safeRequest = record.request;
    const executionMode = safeRequest.executionMode ?? 'standard';

    try {
      let result;
      if (executionMode === 'auto_decision') {
        appendRunEvent(runId, { type: 'phase', phase: 'Routing mission via Decision Model…' });
        const routing = await routeMissionDecision({
          prompt: safeRequest.prompt,
          skills: safeRequest.skills,
          contextBrief: safeRequest.contextBrief,
          memoryCount: safeRequest.memories.length,
        });
        const routedWebMode: WebSearchMode =
          safeRequest.webSearchMode === 'deep'
            ? 'deep'
            : routing.needsWebSearch
              ? 'live'
              : safeRequest.referenceUrls && safeRequest.referenceUrls.length > 0
                ? 'live'
                : 'off';
        const routedRequest: AgentRunRequest = {
          ...safeRequest,
          thinkingLevel: routing.recommendedThinking,
          enableWebSearch: routedWebMode !== 'off',
          webSearchMode: routedWebMode,
        };
        result = routing.useHarness
          ? await runHarnessLoop(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
              decisionRouting: routing,
              onEvent: (evt) => appendRunEvent(runId, evt),
            })
          : await runKovaAgent(routedRequest, {
              preloadedSkillSlugs: routing.selectedSkillSlugs,
              onEvent: (evt) => appendRunEvent(runId, evt),
            });
        result.decisionRouting = routing;
        result.executionMode = 'auto_decision';
      } else if (executionMode === 'harness') {
        result = await runHarnessLoop(safeRequest, {
          onEvent: (evt) => appendRunEvent(runId, evt),
        });
      } else {
        result = await runKovaAgent(safeRequest, {
          onEvent: (evt) => appendRunEvent(runId, evt),
        });
      }

      appendRunEvent(runId, { type: 'result', payload: result });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      appendRunEvent(runId, { type: 'error', error: formatted.message });
    }
  };

  app.post('/api/runs', async (req, res) => {
    try {
      const body = req.body as Partial<AgentRunRequest>;
      const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
      const attachments = sanitizeChatAttachments(body?.attachments);
      if (!body || (!rawPrompt && attachments.length === 0)) {
        res.status(400).json({ error: 'A non-empty prompt or file attachment is required.' });
        return;
      }
      if (!body.soul || typeof body.soul.soulMarkdown !== 'string') {
        res.status(400).json({ error: 'Valid agent soul configuration is required.' });
        return;
      }
      assertWithinBudget();

      const executionMode: ExecutionMode =
        body.executionMode === 'auto_decision' || body.executionMode === 'harness'
          ? body.executionMode
          : 'standard';

      const safeRequest: AgentRunRequest = {
        sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 128) : 'default',
        prompt: rawPrompt || DEFAULT_ATTACHMENT_ONLY_PROMPT,
        history: Array.isArray(body.history) ? body.history.slice(-12) : [],
        soul: body.soul,
        memories: Array.isArray(body.memories) ? body.memories.slice(0, 100) : [],
        skills: Array.isArray(body.skills) ? body.skills.slice(0, 50) : [],
        thinkingLevel:
          body.thinkingLevel === 'LOW' ||
          body.thinkingLevel === 'MEDIUM' ||
          body.thinkingLevel === 'HIGH' ||
          body.thinkingLevel === 'XHIGH'
            ? body.thinkingLevel
            : 'HIGH',
        enableWebSearch: body.webSearchMode !== 'off' && Boolean(body.enableWebSearch),
        webSearchMode:
          body.webSearchMode === 'off' || body.webSearchMode === 'live' || body.webSearchMode === 'deep'
            ? body.webSearchMode
            : body.enableWebSearch
              ? 'live'
              : 'off',
        referenceUrls: Array.isArray(body.referenceUrls)
          ? body.referenceUrls.filter((u): u is string => typeof u === 'string').slice(0, 5)
          : undefined,
        attachments: attachments.length > 0 ? attachments : undefined,
        executionMode,
        approvedActionIds: Array.isArray(body.approvedActionIds)
          ? body.approvedActionIds.filter((id): id is string => typeof id === 'string').slice(0, 20)
          : undefined,
        approvalPolicy: body.approvalPolicy ? sanitizeApprovalPolicy(body.approvalPolicy) : undefined,
      };

      const record = createManagedRun(safeRequest);
      void executeManagedRunWorker(record.runId);
      res.status(202).json({
        runId: record.runId,
        runToken: record.capabilityToken,
        status: record.status,
        eventsUrl: `/api/runs/${record.runId}/events?token=${encodeURIComponent(record.capabilityToken)}`,
      });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/runs/:runId/events', (req, res) => {
    const record = getManagedRun(req.params.runId);
    if (!record) {
      res.status(404).json({ error: 'Run session not found or expired.' });
      return;
    }
    const providedToken =
      (typeof req.query.token === 'string' ? req.query.token : undefined) ||
      req.header('x-kova-run-token') ||
      undefined;
    if (!verifyCapabilityToken(providedToken, record.runId, 'run-capability-v1')) {
      recordSecurityAuditEvent({
        event: 'run_events_invalid_capability_token',
        outcome: 'blocked',
        route: '/api/runs/:runId/events',
        actorHint: 'invalid-token',
      });
      res.status(403).json({ error: 'Invalid or missing cryptographic run capability token.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const lastEventId =
      req.header('last-event-id') ||
      (typeof req.query.lastEventId === 'string' ? req.query.lastEventId : undefined);

    const writeSse = (seq: number, event: AgentLiveEvent) => {
      if (res.writableEnded) return;
      res.write(`id: ${seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    };

    const replay = getReplayEventsAfter(record.runId, lastEventId);
    for (const item of replay) {
      writeSse(item.seq, item.event);
    }

    if (record.status === 'completed' || record.status === 'failed' || record.status === 'awaiting_approval') {
      res.end();
      return;
    }

    const unsub = subscribeToRun(record.runId, (stored) => {
      writeSse(stored.seq, stored.event);
      if (
        stored.event.type === 'result' ||
        stored.event.type === 'error'
      ) {
        unsub?.();
        if (!res.writableEnded) {
          res.end();
        }
      }
    });

    res.on('close', () => {
      if (!res.writableFinished && !res.writableEnded) {
        unsub?.();
      }
    });
  });

  app.post('/api/runs/:runId/approve', (req, res) => {
    const record = getManagedRun(req.params.runId);
    if (!record) {
      res.status(404).json({ error: 'Run session not found or expired.' });
      return;
    }
    const providedToken =
      (typeof req.query.token === 'string' ? req.query.token : undefined) ||
      req.header('x-kova-run-token') ||
      undefined;
    if (!verifyCapabilityToken(providedToken, record.runId, 'run-capability-v1')) {
      recordSecurityAuditEvent({
        event: 'run_approve_invalid_capability_token',
        outcome: 'blocked',
        route: '/api/runs/:runId/approve',
        actorHint: 'invalid-token',
      });
      res.status(403).json({ error: 'Invalid or missing cryptographic run capability token.' });
      return;
    }
    const body = (req.body ?? {}) as { approvedActionIds?: unknown };
    const nextIds = Array.isArray(body.approvedActionIds)
      ? body.approvedActionIds.filter((id): id is string => typeof id === 'string').slice(0, 20)
      : [];
    if (nextIds.length === 0) {
      res.status(400).json({ error: 'Provide at least one approved action ID to resume.' });
      return;
    }
    const mergedRequest: AgentRunRequest = {
      ...record.request,
      approvedActionIds: Array.from(
        new Set([...(record.request.approvedActionIds ?? []), ...nextIds]),
      ),
    };
    const resumed = createManagedRun(mergedRequest);
    void executeManagedRunWorker(resumed.runId);
    res.status(202).json({
      runId: resumed.runId,
      runToken: resumed.capabilityToken,
      status: resumed.status,
      eventsUrl: `/api/runs/${resumed.runId}/events?token=${encodeURIComponent(resumed.capabilityToken)}`,
    });
  });

  // Zero-Cost Background Cron Runner Endpoint (for GitHub Actions, cron-job.org, or Vercel Cron)
  app.post('/api/cron/due', async (req, res) => {
    const expectedSecret = (process.env.CRON_SECRET ?? '').trim();
    if (!expectedSecret) {
      res.status(503).json({
        error: 'CRON_SECRET is not configured on the server. Add CRON_SECRET in Settings > Secrets to enable headless cron execution.',
      });
      return;
    }
    const authHeader = (req.header('authorization') ?? '').trim();
    const providedSecret = authHeader.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : '';
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(providedSecret, 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(401).json({ error: 'Unauthorized cron trigger token.' });
      return;
    }

    try {
      assertWithinBudget();
      const body = (req.body ?? {}) as {
        jobs?: Array<{ id?: string; name?: string; prompt?: string }>;
        soul?: AgentRunRequest['soul'];
      };
      const jobs = Array.isArray(body.jobs) ? body.jobs.slice(0, 5) : [];
      if (jobs.length === 0) {
        res.json({ executed: 0, results: [], message: 'No due jobs supplied in cron payload.' });
        return;
      }

      const fallbackSoul: AgentRunRequest['soul'] = body.soul ?? {
        id: 'soul',
        agentName: 'Kova',
        roleTitle: 'Scheduled Headless Worker',
        soulMarkdown: 'Execute concise scheduled research and operations briefs.',
        autonomyMode: 'balanced',
        defaultThinkingLevel: 'LOW',
        enableWebSearch: true,
        autoSaveMemories: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const results: Array<{ id: string; name: string; ok: boolean; summary: string }> = [];
      for (const job of jobs) {
        const prompt = typeof job.prompt === 'string' ? job.prompt.trim() : '';
        const name = typeof job.name === 'string' ? job.name : 'Scheduled Job';
        const id = typeof job.id === 'string' ? job.id : generateEntityId('job');
        if (!prompt) continue;
        try {
          const out = await runKovaAgent({
            sessionId: `cron_${id}`,
            prompt,
            history: [],
            soul: fallbackSoul,
            memories: [],
            skills: [],
            thinkingLevel: 'LOW',
            enableWebSearch: true,
            webSearchMode: 'live',
          });
          results.push({ id, name, ok: true, summary: out.reply.slice(0, 320) });
        } catch (jobErr) {
          results.push({
            id,
            name,
            ok: false,
            summary: jobErr instanceof Error ? jobErr.message : 'Cron job failed.',
          });
        }
      }
      res.json({ executed: results.length, results });
    } catch (err) {
      const formatted = formatAgentApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // ---------------------------------------------------------------------------
  // Autonomous CI & QA Self-Healing Agent (CI Autopilot for GitHub Actions)
  // ---------------------------------------------------------------------------
  app.get('/api/ci-autopilot/status', async (_req, res) => {
    res.json(await getCiAutopilotServerStatus());
  });

  app.get('/api/ci-autopilot/runs', (_req, res) => {
    res.json({ runs: getBufferedCiRuns() });
  });

  app.post('/api/ci-autopilot/test-github', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { repoSlug?: string };
      const result = await testGitHubRepository(String(body.repoSlug ?? ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GitHub connection test failed.' });
    }
  });

  app.post('/api/ci-autopilot/trigger', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        repoSlug?: string;
        workflowFile?: string;
        branch?: string;
        inputs?: Record<string, string>;
        notifyEmail?: string;
        slackWebhookUrl?: string;
      };
      const triggered = await triggerGitHubWorkflow({
        repoSlug: String(body.repoSlug ?? ''),
        workflowFile: String(body.workflowFile ?? ''),
        branch: String(body.branch ?? ''),
        inputs: body.inputs,
      });

      const syntheticRun: CiWorkflowRun = {
        id: `gh_trig_${Date.now().toString(36)}`,
        repoId: 'repo_live',
        repoSlug: triggered.repoSlug,
        runNumber: Math.floor(Date.now() / 1000) % 10_000,
        workflowName: triggered.workflowFile,
        workflowFile: triggered.workflowFile,
        branch: triggered.branch,
        commitSha: 'queued',
        commitMessage: 'Triggered via CI Autopilot',
        triggerSource: 'manual',
        status: 'queued',
        durationSec: 0,
        startedAt: triggered.triggeredAt,
        flakyRetriesUsed: 0,
        autoFixAttemptsUsed: 0,
        jobs: [],
        failures: [],
        notifications: [],
      };
      const notifications = await dispatchCiStatusNotification({
        run: syntheticRun,
        milestone: 'triggered',
        notifyEmail: body.notifyEmail,
        slackWebhookUrl: body.slackWebhookUrl,
      });
      res.json({ ...triggered, run: { ...syntheticRun, notifications }, notifications });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to trigger GitHub workflow.' });
    }
  });

  app.post('/api/ci-autopilot/sync', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        repoId?: string;
        repoSlug?: string;
        workflowFile?: string;
      };
      const runs = await syncGitHubWorkflowRuns({
        repoId: String(body.repoId || 'repo_primary'),
        repoSlug: String(body.repoSlug ?? ''),
        workflowFile: body.workflowFile,
      });
      res.json({ runs, syncedAt: new Date().toISOString() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to sync GitHub Actions runs.' });
    }
  });

  app.post('/api/ci-autopilot/rerun-failed', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        run?: CiWorkflowRun;
        notifyEmail?: string;
        slackWebhookUrl?: string;
      };
      if (!body.run) {
        res.status(400).json({ error: 'Workflow run object is required.' });
        return;
      }
      if (!body.run.isSimulated && body.run.githubRunId) {
        await rerunFailedGitHubJobs({
          repoSlug: body.run.repoSlug,
          githubRunId: body.run.githubRunId,
        });
      }
      const updatedRun: CiWorkflowRun = {
        ...body.run,
        status: 'retrying_flaky',
        flakyRetriesUsed: (body.run.flakyRetriesUsed ?? 0) + 1,
      };
      const notifications = await dispatchCiStatusNotification({
        run: updatedRun,
        milestone: 'retrying_flaky',
        notifyEmail: body.notifyEmail,
        slackWebhookUrl: body.slackWebhookUrl,
      });
      res.json({
        ok: true,
        run: {
          ...updatedRun,
          notifications: [...(body.run.notifications ?? []), ...notifications],
        },
        notifications,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to re-run failed jobs.' });
    }
  });

  app.post('/api/ci-autopilot/heal', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        run?: CiWorkflowRun;
        engine?: CiRepairEngine;
        modelName?: string;
        deliveryMode?: CiDeliveryMode;
        notifyEmail?: string;
        slackWebhookUrl?: string;
        simulationMode?: boolean;
      };
      if (!body.run) {
        res.status(400).json({ error: 'Provide a tracked workflow run to diagnose and heal.' });
        return;
      }
      const allowedEngines: CiRepairEngine[] = [
        'auto',
        'claude',
        'antigravity',
        'local_llm',
        'openai',
        'openrouter',
        'groq',
      ];
      const engine: CiRepairEngine =
        body.engine && allowedEngines.includes(body.engine) ? body.engine : 'auto';

      const result = await runCiSelfHealing({
        run: body.run,
        engine,
        modelName: body.modelName,
        deliveryMode: body.deliveryMode,
        notifyEmail: body.notifyEmail,
        slackWebhookUrl: body.slackWebhookUrl,
        simulationMode: Boolean(body.simulationMode),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CI self-healing failed.' });
    }
  });

  app.post('/api/ci-autopilot/notify', async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        run?: CiWorkflowRun;
        milestone?: CiMilestone;
        notifyEmail?: string;
        slackWebhookUrl?: string;
      };
      if (!body.run || !body.milestone) {
        res.status(400).json({ error: 'Run and milestone are required.' });
        return;
      }
      const notifications = await dispatchCiStatusNotification({
        run: body.run,
        milestone: body.milestone,
        notifyEmail: body.notifyEmail,
        slackWebhookUrl: body.slackWebhookUrl,
      });
      res.json({ ok: true, notifications });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Status notification failed.' });
    }
  });

  app.post('/api/ci-autopilot/webhook/github', async (req, res) => {
    const secret = (process.env.CI_WEBHOOK_SECRET ?? '').trim();
    if (!secret) {
      res.status(503).json({
        error:
          'CI_WEBHOOK_SECRET is not configured on the server. Add CI_WEBHOOK_SECRET in server environment variables and matching CI_AUTOPILOT_WEBHOOK_SECRET in GitHub Actions.',
      });
      return;
    }
    const rawBody =
      (req as express.Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});
    const sigHeader =
      req.header('x-ci-autopilot-signature-256') ||
      req.header('x-kova-signature-256') ||
      req.header('x-hub-signature-256');
    if (!verifyCiWebhookSignature(rawBody, sigHeader, secret)) {
      recordSecurityAuditEvent({
        event: 'ci_webhook_invalid_signature',
        outcome: 'blocked',
        route: '/api/ci-autopilot/webhook/github',
        actorHint: 'hmac-mismatch',
      });
      res.status(401).json({ error: 'Invalid HMAC-SHA256 webhook signature.' });
      return;
    }

    try {
      const outcome = await handleInboundCiWebhook((req.body ?? {}) as Record<string, unknown>);
      res.json(outcome);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to process CI webhook.' });
    }
  });

  // Agent Harness MCP Server Registry & Regression Eval Runner (extracted router)
  app.use('/api', createHarnessRouter());

  // OpenAI-Compatible /api/v1 Auto-Router & Editor API (FreeAI-style)
  app.use('/api/v1', createOpenAiCompatRouter());

  // Machine-readable AI discovery files (llms.txt, llms-full.txt, OpenAPI 3.1.0)
  app.get('/llms.txt', (req, res) => {
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(renderLlmsTxt(`${proto}://${host}`));
  });

  app.get('/llms-full.txt', (req, res) => {
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(renderLlmsFullTxt(`${proto}://${host}`));
  });

  app.get('/openapi.json', (req, res) => {
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  // Crawlable Public Product, Docs, Pricing, Privacy Policy, and Terms of Service SSR Routes
  app.get(['/overview', '/docs', '/pricing', '/privacy', '/terms'], (req, res) => {
    const slug = req.path.replace(/^\/+/, '');
    if (!isPublicSeoPageSlug(slug)) {
      res.status(404).send('Not found');
      return;
    }
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    const origin = `${proto}://${host}`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(renderPublicSeoPage(slug, origin));
  });

  app.get('/robots.txt', (req, res) => {
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(renderRobotsTxt(`${proto}://${host}`));
  });

  app.get('/sitemap.xml', (req, res) => {
    const proto = (req.header('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
    const host = req.header('x-forwarded-host') || req.get('host') || 'www.agentkova.com';
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(renderSitemapXml(`${proto}://${host}`));
  });

  // Guarantee JSON error responses for any unmatched /api/* path or unexpected middleware failure
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (req.path.startsWith('/api')) {
        const rawStatus =
          typeof (err as { status?: unknown; statusCode?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : typeof (err as { statusCode?: unknown })?.statusCode === 'number'
              ? (err as { statusCode: number }).statusCode
              : 500;
        const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
        const isClientError = status >= 400 && status < 500;
        const errMessage = err instanceof Error ? err.message : 'Internal server error.';
        const responseMessage =
          isClientError && (err as { type?: string })?.type === 'entity.parse.failed'
            ? 'Invalid JSON request body.'
            : isClientError && (err as { type?: string })?.type === 'entity.too.large'
              ? 'Request payload exceeds the 18 MB limit.'
              : errMessage;
        if (!isClientError) {
          console.error('[API Unhandled Error]', req.path, errMessage);
        }
        res.status(status).json({ error: responseMessage });
        return;
      }
      next(err);
    },
  );

  return app;
}

