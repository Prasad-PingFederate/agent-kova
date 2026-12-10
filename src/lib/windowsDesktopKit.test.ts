import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWindowsFixOllamaCorsCmd,
  buildWindowsInstallerPs1,
  buildWindowsQuickLauncherCmd,
  buildWindowsSelfHostCmd,
  sanitizeDesktopAppUrl,
} from './windowsDesktopKit.ts';

test('sanitizeDesktopAppUrl strips paths/unsafe schemes and keeps clean origin', () => {
  assert.equal(sanitizeDesktopAppUrl('https://www.agentkova.com/code?x=1'), 'https://www.agentkova.com');
  assert.equal(sanitizeDesktopAppUrl('javascript:alert(1)'), 'https://www.agentkova.com');
  assert.equal(sanitizeDesktopAppUrl(''), 'https://www.agentkova.com');
});

test('buildWindowsInstallerPs1 generates valid Start Menu + Desktop shortcut and OLLAMA_ORIGINS setup', () => {
  const ps1 = buildWindowsInstallerPs1({
    appUrl: 'https://www.agentkova.com',
    appName: 'Kova Desktop',
    enableOllamaCors: true,
  });
  assert.ok(ps1.includes('--app=$AppUrl'));
  assert.ok(ps1.includes('OLLAMA_ORIGINS'));
  assert.ok(ps1.includes('CreateShortcut'));
});

test('buildWindowsQuickLauncherCmd and buildWindowsSelfHostCmd generate working Windows launchers', () => {
  const cmd = buildWindowsQuickLauncherCmd({ appUrl: 'https://www.agentkova.com' });
  assert.ok(cmd.includes('msedge.exe'));
  assert.ok(cmd.includes('--app="%KOVA_URL%"'));

  const selfHost = buildWindowsSelfHostCmd();
  assert.ok(selfHost.includes('npm run build'));
  assert.ok(selfHost.includes('http://localhost:3000'));
});

test('buildWindowsFixOllamaCorsCmd stops tray app, sets OLLAMA_ORIGINS, restarts, and verifies 127.0.0.1:11434', () => {
  const fixCmd = buildWindowsFixOllamaCorsCmd();
  assert.ok(fixCmd.includes('taskkill /IM "ollama app.exe" /F'));
  assert.ok(fixCmd.includes('taskkill /IM ollama.exe /F'));
  assert.ok(fixCmd.includes('setx OLLAMA_ORIGINS "*"'));
  assert.ok(fixCmd.includes('http://127.0.0.1:11434/api/tags'));
});

