# CI Autopilot — Standalone Agent (office-org/b4igo)

Run CI Autopilot completely independently on your office server, cloud VM, Docker host, or workstation.

## 1. Authenticate Private Repo Access
```bash
gh auth login
gh auth status
```

## 2. Configure Repair Engine
- **System CLI (Recommended):** Install `claude` (Claude Code CLI) or `gemini` / `antigravity` CLI on the host; CI Autopilot auto-detects them.
- **Local LLM:** Start Ollama (`ollama serve`) and set `LOCAL_LLM_BASE_URL=http://127.0.0.1:11434/v1`.
- **Cloud API Keys:** Set `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, or `GROQ_API_KEY` in `.env`.

## 3. Run 24/7 (Even When Your Laptop Sleeps)
```bash
# Trigger now, wait through the 1.5–2h suite, retry flakes, and auto-open Draft PRs
npm run trigger

# Or run continuously in Docker / office server
docker compose up -d --build
```

Suggested server crontab for nightly scheduled runs: `0 23 * * * cd /opt/ci-autopilot && npm run trigger >> autopilot.log 2>&1`