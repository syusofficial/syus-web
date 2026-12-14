/**
 * 문의 채팅 — 브라우저·서버가 함께 쓰는 규칙 (2026-12-14 신설)
 *
 * 사장님 결정: 「이모티콘 없이 글자와 기호만, 사진 첨부는 가능」.
 * 여기서 「이모티콘」은 휴대폰 이모지 자판에서 들어가는 그림 문자다.
 *   - 막는 것: 기본이 그림으로 보이는 글자(Emoji_Presentation), 그림 문자 영역(U+1F000~1FAFF),
 *     국기 글자, 피부색 꾸밈, 그림으로 바꾸는 꾸밈 글자(U+FE0F), 여러 그림을 잇는 글자(U+200D), 키캡(U+20E3).
 *   - 허용하는 것: 한글·영문·숫자, ★ ♥ © ™ → ※ 같은 글자형 기호, ㅠㅠ ^^ :) 같은 글자 이모티콘.
 *     (♥ 하나만 치면 글자, 이모지 자판에서 ❤️를 고르면 꾸밈 글자가 붙어 그림 → 꾸밈 글자를 떼면 글자 ♥만 남는다.)
 * 같은 규칙을 DB 제약(contact_messages_no_emoji)이 한 번 더 지킨다.
 */

export const CHAT_BODY_MAX = 2000;
export const CHAT_PHOTOS_PER_MESSAGE = 3;
export const CHAT_BUCKET = "contact-files";
/** 서버로 올리기 전에 줄이는 긴 변 길이(px). 위치정보(EXIF)도 이때 빠진다. */
export const CHAT_PHOTO_MAX_EDGE = 2000;
/** 사진 원본으로 받아 줄 수 있는 크기 — 줄인 뒤 보관함 한도는 5MB. */
export const CHAT_PHOTO_SOURCE_MAX_BYTES = 25 * 1024 * 1024;

// 문자열로 만드는 이유: tsconfig target이 ES2017이라 정규식 글자(/.../u)에 \p{...}를 쓰면 타입 검사가 막는다.
// 실제로 돌리는 브라우저·Node는 모두 지원한다(Chrome 64·Safari 11.1·Node 10 이상).
const EMOJI_SOURCE =
  "[\\p{Emoji_Presentation}\\p{Regional_Indicator}\\p{Emoji_Modifier}\\u{FE0F}\\u{20E3}\\u{200D}\\u{1F000}-\\u{1FAFF}]";
const EMOJI_PATTERN = new RegExp(EMOJI_SOURCE, "u");
const EMOJI_PATTERN_GLOBAL = new RegExp(EMOJI_SOURCE, "gu");

export function hasEmoji(text: string): boolean {
  return EMOJI_PATTERN.test(text);
}

/** 이모지를 걷어 낸 글. 그림만 빠지고 글자는 그대로 남는다. */
export function stripEmoji(text: string): string {
  return text.replace(EMOJI_PATTERN_GLOBAL, "");
}

/** 비회원 대화 열쇠 모양 — 서버가 만드는 값(24바이트 base64url = 32자). */
export const ACCESS_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export type ChatSender = "user" | "admin";

export type ChatPhoto = { path: string; url: string | null };

export type ChatMessage = {
  id: number;
  sender: ChatSender;
  body: string;
  photos: ChatPhoto[];
  createdAt: string;
};

export type ChatThreadInfo = {
  id: string;
  category: string;
  status: "open" | "closed";
  name: string;
  createdAt: string;
};

export type ChatThreadSummary = {
  token: string;
  category: string;
  status: "open" | "closed";
  createdAt: string;
  lastMessageAt: string | null;
  /** 운영자 답이 왔는데 아직 안 읽음 */
  unread: boolean;
};

/** "12. 14. 오후 3:02" — 한국 시간 */
export function formatChatTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** 이 브라우저가 기억하는 비회원 대화 열쇠들 (최근 것이 앞). */
export const LOCAL_TOKENS_KEY = "syus-contact-chats";
