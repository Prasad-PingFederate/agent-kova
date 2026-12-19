import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';

export function ConnectionStatusBadge({
  serverReachable = true,
  isLocalLlm = false,
}: {
  serverReachable?: boolean;
  isLocalLlm?: boolean;
}) {
  const isOnline = useOnlineStatus();
  if (isOnline && serverReachable) return null;

  const label = !isOnline ? 'Offline Mode' : 'Backend Reconnecting';

  const title = !isOnline
    ? isLocalLlm
      ? 'Browser is offline — Local LLM and cached workspace stay available.'
      : 'Browser is offline — cached workspace and Local LLMs stay available.'
    : 'Cloud API temporarily unreachable — cached workspace and Local LLMs remain available.';

  return (
    <span
      role="status"
      title={title}
      className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-2 py-1 text-xs font-medium text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0"
    >
      <WifiOff className="w-3 h-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
