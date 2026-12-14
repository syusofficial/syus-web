/**
 * 운영자 알림 메일 받는 사람 — 2026-12-14 admin-digest/route.ts에서 꺼내 공용으로.
 * 아침 요약 메일과 문의 채팅 새 메시지 알림이 같은 사람에게 가야 한다(한쪽만 고쳐지면 알림이 갈라진다).
 *
 * 1) ADMIN_DIGEST_TO (쉼표 구분 다중 허용) — 최우선
 * 2) 없으면 profiles.role = 'admin' 인 회원의 이메일
 *    profiles.email이 비어 있으면 auth.users에서 한 번 더 확인한다.
 * → 환경변수를 안 넣어도 동작해야 한다.
 * 서버 전용(service role 클라이언트를 받는다).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function resolveAdminRecipients(admin: SupabaseClient, logTag = "adminRecipients"): Promise<string[]> {
  const fromEnv = (process.env.ADMIN_DIGEST_TO ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fromEnv.length > 0) return fromEnv;

  try {
    const { data, error } = await admin.from("profiles").select("id, email").eq("role", "admin");
    if (error) {
      console.error(`[${logTag}] 관리자 프로필 조회 실패:`, error.message);
      return [];
    }

    const emails: string[] = [];
    for (const row of (data ?? []) as { id: string; email: string | null }[]) {
      if (row.email) {
        emails.push(row.email);
        continue;
      }
      // profiles.email이 비어 있는 계정 대비 — auth.users에서 보강
      try {
        const { data: authUser } = await admin.auth.admin.getUserById(row.id);
        if (authUser.user?.email) emails.push(authUser.user.email);
      } catch {
        // 무시 — 다른 관리자 계정으로 계속 진행
      }
    }
    return [...new Set(emails)];
  } catch (err) {
    console.error(`[${logTag}] 수신자 확인 중 예외:`, err instanceof Error ? err.message : err);
    return [];
  }
}
