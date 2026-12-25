import { getSession, signOut } from 'next-auth/react';

/**
 * 登出並回登入頁。
 *
 * Auth.js 每個請求都會順手更新登入 cookie，登出當下還在路上的請求，晚到的回應會把 cookie 寫回來，
 * 使用者以為登出了其實還登入著。所以登出後再問一次伺服器，還登入著就再登出。
 * ponytail: 只擋得住「確認之前」晚到的回應；要完全擋住得在伺服器端記錄登出時間、讓舊 cookie 失效。
 */
export async function signOutCompletely(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await signOut({ redirect: false });
    if (!(await getSession())) break;
  }
  window.location.href = '/login';
}
