/**
 * Safe localStorage wrapper that never throws SecurityError/QuotaExceededError
 * (prevents white screens in Instagram in-app browser, Safari Private Mode, or restricted WebViews).
 */

export function safeGetItem(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage restriction errors safely
  }
}

export function safeRemoveItem(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage restriction errors safely
  }
}

export async function safeParseJsonResponse(res: Response): Promise<any> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const isHtml = text.trim().startsWith('<');
    if (isHtml) {
      throw new Error('Server is temporarily busy or waking up. Please try again in a few seconds.');
    }
    throw new Error('Received an invalid response from server. Please try again.');
  }
}
