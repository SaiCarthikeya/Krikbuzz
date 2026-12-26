import type { Ball } from '@krikbuzz/shared';

const WICKET_ALERTS_KEY = 'krikbuzz_wicket_alerts';

export type NotificationPermissionState = NotificationPermission | 'unsupported';

export function isNotificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermissionState {
  if (!isNotificationsSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function readWicketAlertsEnabled(): boolean {
  try {
    return window.localStorage.getItem(WICKET_ALERTS_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeWicketAlertsEnabled(enabled: boolean): void {
  try {
    if (enabled) {
      window.localStorage.setItem(WICKET_ALERTS_KEY, 'true');
    } else {
      window.localStorage.removeItem(WICKET_ALERTS_KEY);
    }
  } catch {
    // Ignore storage errors in private or restricted browsing modes
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isNotificationsSupported()) return 'unsupported';
  try {
    return await window.Notification.requestPermission();
  } catch {
    return getNotificationPermission();
  }
}

function buildWicketNotificationContent(ball: Ball): { title: string; body: string } {
  const dismissal = ball.wicketType ? ` (${ball.wicketType})` : '';
  const title = `WICKET! ${ball.batter}${dismissal}`;
  const body = `b ${ball.bowler} · ${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} ov)`;
  return { title, body };
}

export async function showWicketNotification(ball: Ball): Promise<boolean> {
  if (!isNotificationsSupported() || window.Notification.permission !== 'granted') {
    return false;
  }

  const { title, body } = buildWicketNotificationContent(ball);
  const tag = `krikbuzz-wicket-${ball.matchId}-${ball.seq}`;
  const options: NotificationOptions = {
    body,
    tag,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct window Notification below
  }

  try {
    const notification = new window.Notification(title, options);
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}
