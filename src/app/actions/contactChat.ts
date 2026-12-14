"use server";

/**
 * 문의 채팅 — 문의자(회원·비회원) server action. 2026-12-14 신설.
 *
 * 누가 이 대화의 주인인가
 *   모든 대화방에는 서버가 만든 무작위 열쇠(access_token, 32자)가 있다.
 *   비회원은 이 열쇠로만 대화를 연다(메일 링크 #t=… + 이 브라우저에 기억).
 *   회원은 마이페이지 목록에서 자기 대화의 열쇠를 받아 같은 길로 연다(로그인 세션으로 확인 후 건넴).
 *   열쇠는 주소의 # 뒤에만 실린다 — 서버 기록·다른 사이트로 넘어가는 주소(Referer)에 남지 않는다.
 *
 * 브라우저는 두 표를 직접 못 읽는다. 여기서 열쇠를 확인한 뒤 service role로 읽고 쓴다.
 */

import { createClient } from "@/lib/supabase/server";
import { CONTACT_CATEGORIES } from "@/lib/constants";
import {
  ACCESS_TOKEN_PATTERN,
  CHAT_BODY_MAX,
  hasEmoji,
  type ChatMessage,
  type ChatThreadInfo,
  type ChatThreadSummary,
} from "@/lib/contactChat/shared";
import {
  createUploadSlots,
  db,
  loadMessages,
  newAccessToken,
  postMessage,
  type ThreadRow,
} from "@/lib/contactChat/server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 같은 이메일(또는 같은 회원)이 하루에 새로 열 수 있는 문의 수 */
const NEW_THREADS_PER_DAY = 3;
/** 사이트 전체에서 한 시간에 새로 열리는 문의 수 상한 — 자동 등록 공격 차단기 */
const NEW_THREADS_PER_HOUR_SITEWIDE = 30;

const THREAD_COLUMNS =
  "id, access_token, user_id, name, email, phone, category, status, created_at, last_message_at, last_sender, admin_last_read_at, user_last_read_at, admin_notified_at, user_notified_at, closed_at";

async function threadByToken(token: string): Promise<ThreadRow | null> {
  if (typeof token !== "string" || !ACCESS_TOKEN_PATTERN.test(token)) return null;
  const { data } = await db().from("contact_threads").select(THREAD_COLUMNS).eq("access_token", token).maybeSingle();
  return (data as ThreadRow | null) ?? null;
}

function info(t: ThreadRow): ChatThreadInfo {
  return { id: t.id, category: t.category, status: t.status, name: t.name, createdAt: t.created_at };
}

async function sessionUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** 문의 시작 화면의 이름·이메일 미리 채우기 */
export async function getContactPrefill(): Promise<{ isMember: boolean; name: string; email: string }> {
  const { supabase, user } = await sessionUser();
  if (!user) return { isMember: false, name: "", email: "" };
  const { data: profile } = await supabase.from("profiles").select("name").eq("id", user.id).maybeSingle();
  return {
    isMember: true,
    name: (profile?.name as string | null) ?? (user.user_metadata?.name as string | undefined) ?? "",
    email: user.email ?? "",
  };
}

export type StartThreadInput = {
  category: string;
  name: string;
  email: string;
  phone?: string;
  privacyAgreed: boolean;
  /** 사람 눈에는 안 보이는 칸 — 채워져 오면 자동 등록기 */
  website?: string;
};

export async function startContactThread(
  input: StartThreadInput
): Promise<{ ok: true; token: string; thread: ChatThreadInfo } | { ok: false; message: string }> {
  const category = String(input.category ?? "").trim();
  const name = String(input.name ?? "").trim();
  const phone = String(input.phone ?? "").trim();
  const { user } = await sessionUser();
  // 회원은 로그인 계정 이메일로 묶는다(다른 주소로 답을 받을 이유가 없고, 남의 주소로 열 수도 없게)
  const email = (user?.email ?? String(input.email ?? "")).trim().toLowerCase();

  if (input.website) return { ok: false, message: "문의를 시작하지 못했어요." };
  if (!(CONTACT_CATEGORIES as readonly string[]).includes(category)) return { ok: false, message: "문의 유형을 골라 주세요." };
  if (!name || name.length > 50) return { ok: false, message: "이름을 50자 안으로 적어 주세요." };
  if (!EMAIL_PATTERN.test(email) || email.length > 254) return { ok: false, message: "답변을 받을 이메일을 확인해 주세요." };
  if (phone.length > 30) return { ok: false, message: "연락처를 확인해 주세요." };
  if (hasEmoji(name)) return { ok: false, message: "이름에는 이모지를 쓸 수 없어요." };
  if (!input.privacyAgreed) return { ok: false, message: "만 14세 이상 확인과 개인정보 수집·이용에 동의해 주세요." };

  const supabase = db();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  const mine = user
    ? supabase.from("contact_threads").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", dayAgo)
    : supabase.from("contact_threads").select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", dayAgo);
  const [{ count: myCount }, { count: siteCount }] = await Promise.all([
    mine,
    supabase.from("contact_threads").select("id", { count: "exact", head: true }).gte("created_at", hourAgo),
  ]);
  if ((myCount ?? 0) >= NEW_THREADS_PER_DAY) {
    return { ok: false, message: `새 문의는 하루 ${NEW_THREADS_PER_DAY}건까지 열 수 있어요. 열어 두신 대화에 이어서 남겨 주세요.` };
  }
  if ((siteCount ?? 0) >= NEW_THREADS_PER_HOUR_SITEWIDE) {
    return { ok: false, message: "지금 문의가 몰려 잠시 받을 수 없어요. 조금 뒤 다시 시도해 주세요." };
  }

  const token = newAccessToken();
  const { data, error } = await supabase
    .from("contact_threads")
    .insert({
      access_token: token,
      user_id: user?.id ?? null,
      name,
      email,
      phone: phone || null,
      category,
      privacy_agreed_at: new Date().toISOString(),
    })
    .select(THREAD_COLUMNS)
    .single();
  if (error || !data) {
    console.error("[startContactThread] 저장 실패:", error?.message);
    return { ok: false, message: "문의를 시작하지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  return { ok: true, token, thread: info(data as ThreadRow) };
}

/** 대화 열기 / 새 메시지 받기(afterId 뒤의 것만). 열 때마다 「문의자가 읽음」으로 표시한다. */
export async function getContactThread(
  token: string,
  afterId = 0
): Promise<{ ok: true; thread: ChatThreadInfo; messages: ChatMessage[] } | { ok: false; message: string }> {
  const thread = await threadByToken(token);
  if (!thread) return { ok: false, message: "대화를 찾을 수 없어요. 메일로 받은 링크를 다시 열어 주세요." };
  const messages = await loadMessages(thread.id, Number.isFinite(afterId) ? Math.max(0, afterId) : 0);
  if (messages.length > 0 || afterId === 0) {
    await db().from("contact_threads").update({ user_last_read_at: new Date().toISOString() }).eq("id", thread.id);
  }
  return { ok: true, thread: info(thread), messages };
}

export async function requestContactUploadSlots(token: string, count: number) {
  const thread = await threadByToken(token);
  if (!thread) return { ok: false as const, message: "대화를 찾을 수 없어요." };
  if (thread.status === "closed") return { ok: false as const, message: "닫힌 문의예요. 새 문의로 남겨 주세요." };
  return createUploadSlots(thread.id, count);
}

export async function sendContactMessage(token: string, body: string, photoPaths: string[]) {
  if (typeof body !== "string" || body.length > CHAT_BODY_MAX * 2) {
    return { ok: false as const, message: "보낼 내용을 확인해 주세요." };
  }
  const thread = await threadByToken(token);
  if (!thread) return { ok: false as const, message: "대화를 찾을 수 없어요." };
  return postMessage(thread, "user", body, photoPaths);
}

/**
 * 내 문의 목록 — 이 브라우저가 기억하는 열쇠들 + (로그인했다면) 내 계정의 대화.
 * 회원에게는 여기서 처음 열쇠를 건넨다(세션으로 주인 확인).
 */
export async function listMyContactThreads(localTokens: string[]): Promise<ChatThreadSummary[]> {
  const tokens = (Array.isArray(localTokens) ? localTokens : [])
    .filter((t) => typeof t === "string" && ACCESS_TOKEN_PATTERN.test(t))
    .slice(0, 20);
  const { user } = await sessionUser();
  const supabase = db();

  const rows: ThreadRow[] = [];
  if (tokens.length > 0) {
    const { data } = await supabase.from("contact_threads").select(THREAD_COLUMNS).in("access_token", tokens);
    rows.push(...((data ?? []) as ThreadRow[]));
  }
  if (user) {
    const { data } = await supabase
      .from("contact_threads")
      .select(THREAD_COLUMNS)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(30);
    for (const r of (data ?? []) as ThreadRow[]) if (!rows.some((x) => x.id === r.id)) rows.push(r);
  }

  return rows
    .map((t) => ({
      token: t.access_token,
      category: t.category,
      status: t.status,
      createdAt: t.created_at,
      lastMessageAt: t.last_message_at,
      unread:
        t.last_sender === "admin" &&
        !!t.last_message_at &&
        (!t.user_last_read_at || new Date(t.user_last_read_at) < new Date(t.last_message_at)),
    }))
    .sort((a, b) => (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt));
}
