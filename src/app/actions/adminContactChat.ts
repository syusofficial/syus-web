"use server";

/**
 * 문의 채팅 — 관리자 server action. 2026-12-14 신설.
 * 모든 함수는 assertAdmin(쿠키 세션 + profiles.role 서버 확인)을 먼저 통과해야 한다.
 */

import { assertAdmin } from "@/lib/adminGuard";
import type { ChatMessage } from "@/lib/contactChat/shared";
import { createUploadSlots, db, loadMessages, postMessage, type ThreadRow } from "@/lib/contactChat/server";

const THREAD_COLUMNS =
  "id, access_token, user_id, name, email, phone, category, status, created_at, last_message_at, last_sender, admin_last_read_at, user_last_read_at, admin_notified_at, user_notified_at, closed_at";

export type AdminThreadSummary = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  category: string;
  isMember: boolean;
  status: "open" | "closed";
  createdAt: string;
  lastMessageAt: string | null;
  lastSender: "user" | "admin" | null;
  /** 문의자 메시지를 아직 안 읽음 */
  unread: boolean;
  /** 문의자가 운영자 답을 읽었는가 */
  userRead: boolean;
};

function summary(t: ThreadRow): AdminThreadSummary {
  const last = t.last_message_at ? new Date(t.last_message_at) : null;
  return {
    id: t.id,
    name: t.name,
    email: t.email,
    phone: t.phone,
    category: t.category,
    isMember: !!t.user_id,
    status: t.status,
    createdAt: t.created_at,
    lastMessageAt: t.last_message_at,
    lastSender: t.last_sender,
    unread: t.last_sender === "user" && !!last && (!t.admin_last_read_at || new Date(t.admin_last_read_at) < last),
    userRead: t.last_sender === "admin" && !!last && !!t.user_last_read_at && new Date(t.user_last_read_at) >= last,
  };
}

async function threadById(id: string): Promise<ThreadRow | null> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await db().from("contact_threads").select(THREAD_COLUMNS).eq("id", id).maybeSingle();
  return (data as ThreadRow | null) ?? null;
}

/** 대화 목록 — 메시지가 하나라도 있는 대화만(문의를 열고 아무것도 안 보낸 빈 방은 숨긴다) */
export async function adminListContactThreads(): Promise<
  { ok: true; threads: AdminThreadSummary[] } | { ok: false; message: string; missingTable?: boolean }
> {
  const guard = await assertAdmin();
  if (guard.error) return { ok: false, message: guard.error };
  const { data, error } = await db()
    .from("contact_threads")
    .select(THREAD_COLUMNS)
    .not("last_message_at", "is", null)
    .order("last_message_at", { ascending: false })
    .limit(200);
  if (error) {
    // 표를 아직 안 만들었을 때(SQL 미실행) — 관리자 화면이 깨지지 않고 안내만 하게
    const missing = /relation .* does not exist|Could not find the table/i.test(error.message);
    return { ok: false, message: missing ? "채팅용 DB 설정(SQL)이 아직 실행되지 않았습니다." : error.message, missingTable: missing };
  }
  return { ok: true, threads: ((data ?? []) as ThreadRow[]).map(summary) };
}

export async function adminGetContactThread(
  id: string,
  afterId = 0
): Promise<{ ok: true; thread: AdminThreadSummary; messages: ChatMessage[] } | { ok: false; message: string }> {
  const guard = await assertAdmin();
  if (guard.error) return { ok: false, message: guard.error };
  const thread = await threadById(id);
  if (!thread) return { ok: false, message: "대화를 찾을 수 없습니다." };
  const messages = await loadMessages(thread.id, Math.max(0, afterId || 0));
  if (messages.length > 0 || !afterId) {
    const readAt = new Date().toISOString();
    await db().from("contact_threads").update({ admin_last_read_at: readAt }).eq("id", thread.id);
    thread.admin_last_read_at = readAt;
  }
  return { ok: true, thread: summary(thread), messages };
}

export async function adminRequestContactUploadSlots(id: string, count: number) {
  const guard = await assertAdmin();
  if (guard.error) return { ok: false as const, message: guard.error };
  const thread = await threadById(id);
  if (!thread) return { ok: false as const, message: "대화를 찾을 수 없습니다." };
  return createUploadSlots(thread.id, count);
}

export async function adminSendContactMessage(id: string, body: string, photoPaths: string[]) {
  const guard = await assertAdmin();
  if (guard.error) return { ok: false as const, message: guard.error };
  const thread = await threadById(id);
  if (!thread) return { ok: false as const, message: "대화를 찾을 수 없습니다." };
  return postMessage(thread, "admin", body, photoPaths);
}

export async function adminSetContactThreadStatus(
  id: string,
  status: "open" | "closed"
): Promise<{ ok: boolean; message?: string }> {
  const guard = await assertAdmin();
  if (guard.error) return { ok: false, message: guard.error };
  if (status !== "open" && status !== "closed") return { ok: false, message: "잘못된 상태입니다." };
  const { error } = await db()
    .from("contact_threads")
    .update({ status, closed_at: status === "closed" ? new Date().toISOString() : null })
    .eq("id", id);
  return error ? { ok: false, message: error.message } : { ok: true };
}
