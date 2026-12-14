/**
 * 문의 채팅 — 서버 전용 공통 처리 (2026-12-14 신설)
 *
 * 사용자용 server action(app/actions/contactChat.ts)과 관리자용(app/actions/adminContactChat.ts)이
 * 함께 쓰는 부분만 모았다. 권한 판정은 각 action이 먼저 끝내고 여기로 온다.
 *
 * 두 표(contact_threads·contact_messages)는 브라우저가 직접 못 읽는다(RLS 정책 없음).
 * 그래서 여기서는 service role 클라이언트만 쓴다 — 서버 전용, 클라이언트 컴포넌트에서 import 금지.
 */
import { randomBytes } from "crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendMail } from "@/lib/email/send";
import { resolveAdminRecipients } from "@/lib/adminRecipients";
import {
  ContactChatAdminEmail,
  ContactChatReceiptEmail,
  ContactChatReplyEmail,
} from "@/lib/email/templates/contact-chat";
import {
  CHAT_BODY_MAX,
  CHAT_BUCKET,
  CHAT_PHOTOS_PER_MESSAGE,
  hasEmoji,
  type ChatMessage,
  type ChatSender,
} from "@/lib/contactChat/shared";

const SITE = "https://syus.co.kr";
/** 같은 대화에서 알림 메일을 다시 보내기까지의 간격 */
const NOTIFY_GAP_MS = 5 * 60 * 1000;
/** 사진 임시 주소 유효 시간(초) — 대화창은 몇 초마다 새 메시지만 받으므로 한 번 받은 주소를 1시간 쓴다 */
const SIGNED_URL_SECONDS = 60 * 60;
/** 한 대화에서 하루에 올릴 수 있는 사진 수 */
const PHOTOS_PER_DAY = 20;
/** 한 사람이 1분에 보낼 수 있는 메시지 수 */
const MESSAGES_PER_MINUTE = 10;

export type ThreadRow = {
  id: string;
  access_token: string;
  user_id: string | null;
  name: string;
  email: string;
  phone: string | null;
  category: string;
  status: "open" | "closed";
  created_at: string;
  last_message_at: string | null;
  last_sender: ChatSender | null;
  admin_last_read_at: string | null;
  user_last_read_at: string | null;
  admin_notified_at: string | null;
  user_notified_at: string | null;
  closed_at: string | null;
};

type MessageRow = {
  id: number;
  sender: ChatSender;
  body: string;
  attachments: string[];
  created_at: string;
};

export function db(): SupabaseClient {
  return createAdminClient();
}

export function newAccessToken(): string {
  return randomBytes(24).toString("base64url");
}

export function userChatLink(token: string): string {
  return `${SITE}/muol/contact#t=${token}`;
}

export function adminChatLink(threadId: string): string {
  return `${SITE}/admin?tab=contacts&thread=${threadId}`;
}

/** 사진 경로 모양: <대화id>/<시각>-<무작위>.jpg — 다른 대화의 파일을 끌어다 붙이지 못하게 서버가 만든다 */
const PATH_PATTERN = /^[0-9a-f-]{36}\/\d{13}-[a-z0-9]{10}\.jpg$/;

export function newPhotoPath(threadId: string): string {
  const rand = randomBytes(8).toString("hex").slice(0, 10);
  return `${threadId}/${Date.now()}-${rand}.jpg`;
}

/** 메시지 목록 + 사진 임시 주소 */
export async function loadMessages(threadId: string, afterId: number): Promise<ChatMessage[]> {
  const supabase = db();
  const { data, error } = await supabase
    .from("contact_messages")
    .select("id, sender, body, attachments, created_at")
    .eq("thread_id", threadId)
    .gt("id", afterId)
    .order("id", { ascending: true })
    .limit(500);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as MessageRow[];

  const paths = rows.flatMap((r) => r.attachments ?? []);
  const urlByPath = new Map<string, string | null>();
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage.from(CHAT_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
    for (const s of signed ?? []) {
      if (s.path) urlByPath.set(s.path, s.error ? null : s.signedUrl);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    sender: r.sender,
    body: r.body,
    photos: (r.attachments ?? []).map((p) => ({ path: p, url: urlByPath.get(p) ?? null })),
    createdAt: r.created_at,
  }));
}

/** 사진 올릴 자리 — 브라우저가 이 임시 열쇠로 보관함에 직접 올린다(서버를 거치지 않아 용량 제한에 안 걸림) */
export async function createUploadSlots(
  threadId: string,
  count: number
): Promise<{ ok: true; slots: { path: string; token: string }[] } | { ok: false; message: string }> {
  if (!Number.isInteger(count) || count < 1 || count > CHAT_PHOTOS_PER_MESSAGE) {
    return { ok: false, message: `사진은 한 번에 ${CHAT_PHOTOS_PER_MESSAGE}장까지 보낼 수 있어요.` };
  }
  const supabase = db();

  // 하루 사진 수 — 이미 보낸 메시지의 사진을 센다
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recent } = await supabase
    .from("contact_messages")
    .select("attachments")
    .eq("thread_id", threadId)
    .gte("created_at", since);
  const used = ((recent ?? []) as { attachments: string[] }[]).reduce((n, r) => n + (r.attachments?.length ?? 0), 0);
  if (used + count > PHOTOS_PER_DAY) {
    return { ok: false, message: `한 대화에서 하루에 보낼 수 있는 사진(${PHOTOS_PER_DAY}장)을 넘었어요. 내일 다시 보내 주세요.` };
  }

  const slots: { path: string; token: string }[] = [];
  for (let i = 0; i < count; i++) {
    const path = newPhotoPath(threadId);
    const { data, error } = await supabase.storage.from(CHAT_BUCKET).createSignedUploadUrl(path);
    if (error || !data) {
      console.error("[contactChat] 업로드 자리 만들기 실패:", error?.message);
      return { ok: false, message: "사진을 올릴 준비를 하지 못했어요. 잠시 후 다시 시도해 주세요." };
    }
    slots.push({ path, token: data.token });
  }
  return { ok: true, slots };
}

/** 글·사진 검사 후 메시지 저장 + 대화방 갱신 + 알림 메일 예약 */
export async function postMessage(
  thread: ThreadRow,
  sender: ChatSender,
  rawBody: string,
  photoPaths: string[]
): Promise<{ ok: true; message: ChatMessage } | { ok: false; message: string }> {
  const body = (rawBody ?? "").replace(/\r\n/g, "\n").trim();
  const paths = Array.isArray(photoPaths) ? photoPaths : [];

  if (thread.status === "closed" && sender === "user") {
    return { ok: false, message: "닫힌 문의예요. 새 문의로 남겨 주세요." };
  }
  if (!body && paths.length === 0) return { ok: false, message: "보낼 내용을 적어 주세요." };
  if (body.length > CHAT_BODY_MAX) return { ok: false, message: `한 번에 ${CHAT_BODY_MAX}자까지 보낼 수 있어요.` };
  if (hasEmoji(body)) return { ok: false, message: "이모지는 쓸 수 없어요. 글자와 기호로 적어 주세요." };
  if (paths.length > CHAT_PHOTOS_PER_MESSAGE) {
    return { ok: false, message: `사진은 한 번에 ${CHAT_PHOTOS_PER_MESSAGE}장까지 보낼 수 있어요.` };
  }

  const supabase = db();

  // 사진 경로 검사 — 이 대화 폴더의 것이고, 실제로 올라가 있어야 한다
  for (const p of paths) {
    if (typeof p !== "string" || !PATH_PATTERN.test(p) || !p.startsWith(`${thread.id}/`)) {
      return { ok: false, message: "사진 정보가 올바르지 않아요. 다시 첨부해 주세요." };
    }
  }

  // 사진 존재 확인과 1분 10건 확인을 한꺼번에 — DB가 멀어(도쿄) 차례로 물으면 그만큼 느려진다
  const since = new Date(Date.now() - 60 * 1000).toISOString();
  const [existsList, recent] = await Promise.all([
    Promise.all(paths.map((p) => supabase.storage.from(CHAT_BUCKET).exists(p))),
    sender === "user"
      ? supabase
          .from("contact_messages")
          .select("id", { count: "exact", head: true })
          .eq("thread_id", thread.id)
          .eq("sender", "user")
          .gte("created_at", since)
      : Promise.resolve({ count: 0 }),
  ]);
  if (existsList.some((r) => !r.data)) {
    return { ok: false, message: "사진이 아직 다 올라가지 않았어요. 다시 보내 주세요." };
  }
  if ((recent.count ?? 0) >= MESSAGES_PER_MINUTE) {
    return { ok: false, message: "메시지를 너무 빨리 보내고 있어요. 잠시 후 이어서 보내 주세요." };
  }

  const { data: inserted, error } = await supabase
    .from("contact_messages")
    .insert({ thread_id: thread.id, sender, body, attachments: paths })
    .select("id, sender, body, attachments, created_at")
    .single();
  if (error || !inserted) {
    console.error("[contactChat] 메시지 저장 실패:", error?.message);
    return { ok: false, message: "메시지를 보내지 못했어요. 잠시 후 다시 시도해 주세요." };
  }
  const row = inserted as MessageRow;
  const nowIso = row.created_at;

  // 대화방 갱신 — 보낸 쪽은 방금 읽은 것으로 친다
  const patch: Record<string, unknown> = { last_message_at: nowIso, last_sender: sender };
  if (sender === "user") patch.user_last_read_at = nowIso;
  else patch.admin_last_read_at = nowIso;
  // 운영자가 닫힌 대화에 답하면 다시 연다
  if (sender === "admin" && thread.status === "closed") {
    patch.status = "open";
    patch.closed_at = null;
  }

  // 알림 — 마지막 알림 뒤 5분이 지났거나, 상대가 그 알림 뒤에 대화를 읽었으면 다시 알린다
  const notifiedAt = sender === "user" ? thread.admin_notified_at : thread.user_notified_at;
  const otherReadAt = sender === "user" ? thread.admin_last_read_at : thread.user_last_read_at;
  const shouldNotify =
    !notifiedAt ||
    Date.now() - new Date(notifiedAt).getTime() >= NOTIFY_GAP_MS ||
    (otherReadAt !== null && new Date(otherReadAt) > new Date(notifiedAt));
  if (shouldNotify) {
    if (sender === "user") patch.admin_notified_at = nowIso;
    else patch.user_notified_at = nowIso;
  }

  // 대화방 갱신은 화면에 답을 돌려준 뒤에 한다 — 보낸 사람이 기다릴 이유가 없는 일
  after(async () => {
    const { error: upErr } = await supabase.from("contact_threads").update(patch).eq("id", thread.id);
    if (upErr) console.error("[contactChat] 대화방 갱신 실패:", upErr.message);
  });

  // 문의자의 첫 메시지 → 접수 확인 메일(대화 링크). 비회원이 브라우저를 닫아도 돌아올 길.
  if (sender === "user" && !thread.last_message_at) {
    after(async () => {
      try {
        await sendMail({
          to: thread.email,
          subject: `「${thread.category}」 문의가 접수되었습니다`,
          react: ContactChatReceiptEmail({
            name: thread.name,
            category: thread.category,
            link: userChatLink(thread.access_token),
          }),
        });
      } catch (err) {
        console.error("[contactChat] 접수 메일 실패:", err instanceof Error ? err.message : err);
      }
    });
  }

  if (shouldNotify) {
    // 응답을 늦추지 않도록 화면에 답을 돌려준 뒤에 보낸다
    after(async () => {
      try {
        if (sender === "user") {
          const to = await resolveAdminRecipients(supabase, "contactChat");
          for (const addr of to) {
            await sendMail({
              to: addr,
              subject: `[문의 채팅] ${thread.category} · ${thread.name}님`,
              react: ContactChatAdminEmail({
                name: thread.name,
                email: thread.email,
                category: thread.category,
                isMember: !!thread.user_id,
                body,
                photoCount: paths.length,
                link: adminChatLink(thread.id),
              }),
            });
          }
        } else {
          await sendMail({
            to: thread.email,
            subject: `「${thread.category}」 문의에 답변이 도착했습니다`,
            react: ContactChatReplyEmail({
              name: thread.name,
              category: thread.category,
              body,
              photoCount: paths.length,
              link: userChatLink(thread.access_token),
            }),
          });
        }
      } catch (err) {
        console.error("[contactChat] 알림 메일 실패:", err instanceof Error ? err.message : err);
      }
    });
  }

  const [message] = await loadMessages(thread.id, row.id - 1);
  return {
    ok: true,
    message: message ?? {
      id: row.id,
      sender: row.sender,
      body: row.body,
      photos: paths.map((p) => ({ path: p, url: null })),
      createdAt: row.created_at,
    },
  };
}

/**
 * 보관 기간 정리 — 개인정보 처리방침 기준.
 *   사진: 대화가 닫힌 뒤 1년 → 보관함에서 지우고 메시지의 사진 목록을 비운다.
 *   대화 기록: 접수 후 3년 → 대화방째 지운다(메시지는 함께 지워지고, 남은 사진도 지운다).
 * 아침 요약 cron이 하루 한 번 부른다. 한 번에 많이 지우지 않는다(다음 날 이어서).
 */
export async function purgeExpiredContactChats(): Promise<{ photosPurged: number; threadsDeleted: number }> {
  const supabase = db();
  const now = Date.now();
  const oneYearAgo = new Date(now - 365 * 24 * 60 * 60 * 1000).toISOString();
  const threeYearsAgo = new Date(now - 3 * 365 * 24 * 60 * 60 * 1000).toISOString();

  const removeFolder = async (threadId: string) => {
    const { data: files } = await supabase.storage.from(CHAT_BUCKET).list(threadId, { limit: 1000 });
    const paths = (files ?? []).map((f) => `${threadId}/${f.name}`);
    if (paths.length > 0) await supabase.storage.from(CHAT_BUCKET).remove(paths);
  };

  let photosPurged = 0;
  const { data: closedOld } = await supabase
    .from("contact_threads")
    .select("id")
    .eq("status", "closed")
    .lt("closed_at", oneYearAgo)
    .is("photos_purged_at", null)
    .limit(50);
  for (const t of (closedOld ?? []) as { id: string }[]) {
    await removeFolder(t.id);
    // 사진만 있던 메시지는 비우면 빈 메시지가 된다(빈 메시지 금지 제약) — 먼저 안내 글로 바꾼다
    await supabase
      .from("contact_messages")
      .update({ body: "(보관 기간이 지나 사진을 지웠습니다)", attachments: [] })
      .eq("thread_id", t.id)
      .eq("body", "");
    await supabase.from("contact_messages").update({ attachments: [] }).eq("thread_id", t.id);
    await supabase
      .from("contact_threads")
      .update({ photos_purged_at: new Date().toISOString() })
      .eq("id", t.id);
    photosPurged++;
  }

  let threadsDeleted = 0;
  const { data: expired } = await supabase
    .from("contact_threads")
    .select("id")
    .lt("created_at", threeYearsAgo)
    .limit(50);
  for (const t of (expired ?? []) as { id: string }[]) {
    await removeFolder(t.id);
    await supabase.from("contact_threads").delete().eq("id", t.id);
    threadsDeleted++;
  }

  // 채팅 전 양식 문의(contacts 표)도 같은 기준 — 접수 후 3년(처리방침 제4조)
  await supabase.from("contacts").delete().lt("created_at", threeYearsAgo);

  return { photosPurged, threadsDeleted };
}
