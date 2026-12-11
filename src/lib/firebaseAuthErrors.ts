export interface FormattedAuthError {
  code: string;
  message: string;
  isUnauthorizedDomain: boolean;
  hostname?: string;
  consoleUrl?: string;
}

export function formatFirebaseAuthError(
  error: unknown,
  projectId: string,
  currentHostname?: string,
): FormattedAuthError {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const code =
    rawCode ||
    (rawMessage.match(/\((auth\/[a-z0-9-]+)\)/i)?.[1] ?? '');

  if (code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(rawMessage)) {
    const host =
      (currentHostname ?? (typeof window !== 'undefined' ? window.location.hostname : '')).trim() ||
      'your custom domain';
    const rootDomain = host.replace(/^www\./i, '');
    const domainList = rootDomain !== host ? `${host} and ${rootDomain}` : host;
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      hostname: host,
      consoleUrl: `https://console.firebase.google.com/project/${projectId}/authentication/settings`,
      message: `Add ${domainList} to Firebase Authentication → Settings → Authorized domains to enable Google Sign-In on this domain.`,
    };
  }

  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      isUnauthorizedDomain: false,
      message: 'Google sign-in popup was closed before completing.',
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      isUnauthorizedDomain: false,
      message: 'Browser blocked the Google sign-in popup. Allow popups for this site and try again.',
    };
  }

  return {
    code: code || 'auth/error',
    isUnauthorizedDomain: false,
    message: rawMessage || 'Unable to complete Google sign-in.',
  };
}
