/**
 * Client-side Automatic Error Logger
 * Persists user/runtime/payment/network errors to MongoDB via POST /api/errors/log
 */

export interface ClientErrorPayload {
  errorMessage: string;
  errorType?: string;
  statusCode?: number;
  endpoint?: string;
  method?: string;
  errorStack?: string;
  email?: string;
  username?: string;
  details?: Record<string, any>;
}

const nativeFetch =
  typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : fetch;

const recentErrorCache = new Map<string, number>();
const DEDUPE_WINDOW_MS = 3000;

function getStoredUserInfo(): { userId?: string; email?: string; username?: string } {
  try {
    const raw = localStorage.getItem('vishlink_user');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return {
      userId: parsed?._id || parsed?.id || undefined,
      email: parsed?.email || undefined,
      username: parsed?.username || parsed?.name || undefined,
    };
  } catch {
    return {};
  }
}

export async function logClientError(payload: ClientErrorPayload): Promise<void> {
  try {
    const message = String(payload.errorMessage || '').trim();
    if (!message) return;

    const type = String(payload.errorType || 'Frontend Error').trim();
    const dedupeKey = `${type}:${message}`;
    const now = Date.now();
    const lastLoggedAt = recentErrorCache.get(dedupeKey) || 0;
    if (now - lastLoggedAt < DEDUPE_WINDOW_MS) {
      return;
    }
    recentErrorCache.set(dedupeKey, now);

    // Prevent unbounded growth in long-lived sessions
    if (recentErrorCache.size > 100) {
      for (const [k, ts] of recentErrorCache.entries()) {
        if (now - ts > DEDUPE_WINDOW_MS * 4) recentErrorCache.delete(k);
      }
    }

    const storedUser = getStoredUserInfo();
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('vishlink_token') : null;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    await nativeFetch('/api/errors/log', {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({
        errorMessage: message.slice(0, 2000),
        errorType: type,
        source: 'frontend',
        statusCode: payload.statusCode || 0,
        endpoint: payload.endpoint || '',
        method: payload.method || '',
        pageUrl: typeof window !== 'undefined' ? window.location.href : '',
        errorStack: String(payload.errorStack || '').slice(0, 4000),
        userId: storedUser.userId || null,
        email: payload.email || storedUser.email || '',
        username: payload.username || storedUser.username || '',
        details: payload.details || {},
      }),
    });
  } catch {
    // Never let error logging crash or throw
  }
}

let isTrackingInitialized = false;

export function initGlobalErrorTracking(): void {
  if (typeof window === 'undefined' || isTrackingInitialized) return;
  isTrackingInitialized = true;

  // 1. Uncaught JS runtime errors
  window.addEventListener('error', (event) => {
    const msg = event.message || event.error?.message || 'Uncaught window error';
    // Ignore benign ResizeObserver loop notices
    if (msg.includes('ResizeObserver loop')) return;

    logClientError({
      errorMessage: msg,
      errorType: 'Frontend Runtime Error',
      errorStack: event.error?.stack || `${event.filename || ''}:${event.lineno || 0}:${event.colno || 0}`,
    });
  });

  // 2. Unhandled Promise rejections
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      typeof reason === 'string'
        ? reason
        : reason?.message || 'Unhandled Promise Rejection';
    if (!msg || msg.includes('Payment window was closed by the user')) return;

    logClientError({
      errorMessage: msg,
      errorType: 'Unhandled Promise Error',
      errorStack: reason?.stack || '',
    });
  });

  // 3. Wrap fetch to log network failures and non-JSON server/proxy errors
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

    try {
      const response = await nativeFetch(input, init);
      const isApiCall = urlStr.includes('/api/');
      if (!response.ok && isApiCall && !urlStr.includes('/api/errors/log') && !urlStr.includes('/api/admin/')) {
        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          logClientError({
            errorMessage: `HTTP ${response.status} ${response.statusText || 'Request Failed'} on ${urlStr}`,
            errorType: response.status >= 500 ? 'Server Error' : 'API Error',
            statusCode: response.status,
            endpoint: urlStr,
            method,
          });
        }
      }
      return response;
    } catch (networkErr: any) {
      const errName = String(networkErr?.name || '');
      const errMsg = String(networkErr?.message || '');
      const isAborted = errName === 'AbortError' || /abort|cancel/i.test(errMsg);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (!isAborted && !isOffline && urlStr.includes('/api/') && !urlStr.includes('/api/errors/log')) {
        logClientError({
          errorMessage: errMsg || `Network request failed for ${urlStr}`,
          errorType: 'Network Error',
          endpoint: urlStr,
          method,
          errorStack: networkErr?.stack || '',
        });
      }
      throw networkErr;
    }
  };
}
