// In-memory coordination bridge for backend PIN lock (HTTP 423) and sensitive action reauth (HTTP 428).
// Never persists any PIN or secret token to localStorage or sessionStorage.

type ReauthRequester = () => Promise<string | null>;

let sensitiveReauthRequester: ReauthRequester | null = null;

export function registerSensitiveReauthRequester(fn: ReauthRequester | null): void {
  sensitiveReauthRequester = fn;
}

export function notifySessionPinLocked(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pfm:pin-locked'));
  }
}

export async function requestSensitivePinReauth(): Promise<string | null> {
  if (!sensitiveReauthRequester) {
    return null;
  }
  return await sensitiveReauthRequester();
}

export async function handlePinSecurityResponse(
  response: Response,
  retryWithReauth?: (reauthToken: string) => Promise<Response>
): Promise<Response> {
  if (response.status === 423) {
    notifySessionPinLocked();
    return response;
  }
  if (response.status === 428 && retryWithReauth) {
    const reauthToken = await requestSensitivePinReauth();
    if (reauthToken) {
      return await retryWithReauth(reauthToken);
    }
  }
  return response;
}
