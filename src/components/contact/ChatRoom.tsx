"use client";

/**
 * 문의 채팅 대화창 — 문의자 화면(/muol/contact)과 관리자 화면(/admin 문의 탭)이 함께 쓴다. 2026-12-14 신설.
 *
 * - 글자·숫자·기호만. 이모지를 치거나 붙여 넣으면 그 자리에서 빠지고 안내가 잠깐 뜬다(서버·DB도 한 번 더 막는다).
 * - 사진은 한 번에 3장. 고르면 브라우저에서 줄이고(위치정보 제거) 보낼 때 보관함에 직접 올린다.
 * - 새 메시지: 창이 보이는 동안 5초마다 확인, 2분 동안 새 소식이 없으면 15초로 늦춘다. 창이 가려지면 쉰다.
 * - 입력: PC는 Enter로 보내고 Shift+Enter로 줄바꿈. 폰은 Enter가 줄바꿈(보내기 버튼으로 보낸다).
 *   한글 조합 중 Enter는 무시한다(조합 끝 글자가 두 번 보내지는 문제).
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { compressPhoto, PhotoError } from "@/lib/contactChat/compressImage";
import {
  CHAT_BODY_MAX,
  CHAT_BUCKET,
  CHAT_PHOTOS_PER_MESSAGE,
  formatChatTime,
  hasEmoji,
  stripEmoji,
  type ChatMessage,
} from "@/lib/contactChat/shared";

type Fail = { ok: false; message: string };

export type ChatApi = {
  load: (afterId: number) => Promise<{ ok: true; messages: ChatMessage[]; status: "open" | "closed" } | Fail>;
  requestSlots: (count: number) => Promise<{ ok: true; slots: { path: string; token: string }[] } | Fail>;
  send: (body: string, paths: string[]) => Promise<{ ok: true; message: ChatMessage } | Fail>;
};

type Props = {
  api: ChatApi;
  viewer: "user" | "admin";
  /** 상대 이름 표시 — 문의자 화면에서는 「사유유사」, 관리자 화면에서는 문의자 이름 */
  otherLabel: string;
  /** 대화 식별값 — 부모는 이 값을 key로도 넘겨, 대화가 바뀌면 부품을 새로 그린다 */
  threadKey: string;
  /** 위쪽 머리말(문의 유형 등) */
  header?: ReactNode;
  /** 닫힌 대화일 때 문의자에게 보여 줄 다음 행동 */
  closedNote?: ReactNode;
  /** 상태(open/closed)가 바뀔 때 부모에게 알림 */
  onStatus?: (status: "open" | "closed") => void;
  /** 처음 불러오기에 실패했을 때 */
  onLoadError?: (message: string) => void;
};

type Pending = { id: string; blob: Blob; preview: string };

const FAST_MS = 5000;
const SLOW_MS = 15000;
const SLOW_AFTER_MS = 2 * 60 * 1000;

export default function ChatRoom({ api, viewer, otherLabel, threadKey, header, closedNote, onStatus, onLoadError }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<"open" | "closed">("open");
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // 보내기를 누르면 서버 답을 기다리지 않고 말풍선부터 띄운다(서버·DB 왕복이 1~2초 걸린다, 2026-12-14 사장님 지적)
  const [outbox, setOutbox] = useState<{ body: string; previews: string[] } | null>(null);

  const lastIdRef = useRef(0);
  const lastNewsRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 부모가 매번 새 함수를 넘겨도 주기 확인이 다시 시작되지 않게 ref로 최신 것만 들고 있는다
  const apiRef = useRef(api);
  const statusCbRef = useRef(onStatus);
  const loadErrRef = useRef(onLoadError);
  useEffect(() => {
    apiRef.current = api;
    statusCbRef.current = onStatus;
    loadErrRef.current = onLoadError;
  });

  const merge = useCallback((incoming: ChatMessage[]) => {
    if (incoming.length === 0) return;
    lastNewsRef.current = Date.now();
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const next = [...prev, ...incoming.filter((m) => !seen.has(m.id))].sort((a, b) => a.id - b.id);
      lastIdRef.current = next.length ? next[next.length - 1].id : 0;
      return next;
    });
  }, []);

  // 처음 불러오기 + 주기적으로 새 메시지 확인
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // 대화가 바뀌면 부모가 key로 이 부품을 새로 그린다 — 여기서 상태를 비울 필요가 없다
    lastIdRef.current = 0;
    lastNewsRef.current = Date.now();

    const tick = async () => {
      timer = null;
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        try {
          const res = await apiRef.current.load(lastIdRef.current);
          if (cancelled) return;
          if (res.ok) {
            merge(res.messages);
            setStatus(res.status);
            statusCbRef.current?.(res.status);
            setLoaded(true);
          } else if (lastIdRef.current === 0) {
            loadErrRef.current?.(res.message);
            setError(res.message);
            setLoaded(true);
            return; // 열 수 없는 대화 — 더 묻지 않는다
          }
        } catch {
          // 잠깐 끊긴 것 — 다음 차례에 다시
        }
      }
      const idle = Date.now() - lastNewsRef.current > SLOW_AFTER_MS;
      timer = setTimeout(tick, idle ? SLOW_MS : FAST_MS);
    };
    tick();

    const onVisible = () => {
      if (document.visibilityState === "visible" && timer) {
        clearTimeout(timer);
        lastNewsRef.current = Date.now();
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [threadKey, merge]);

  // 새 메시지가 오면 아래로 — 위로 올려 읽는 중이면 그대로 둔다
  const prevCount = useRef(0);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (prevCount.current === 0 || nearBottom) el.scrollTop = el.scrollHeight;
    prevCount.current = messages.length;
  }, [messages]);

  // 보내는 중인 말풍선이 뜨면 늘 맨 아래로 — 방금 내가 보낸 것이다
  useEffect(() => {
    const el = listRef.current;
    if (el && outbox) el.scrollTop = el.scrollHeight;
  }, [outbox]);

  // 미리보기 주소 정리 — 창을 떠날 때만. 보내는 동안 말풍선이 같은 주소를 쓰고, 실패하면 되돌려 놓는다.
  // 빼기·보내기 성공 때는 그 자리에서 직접 푼다.
  const pendingRef = useRef<Pending[]>([]);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);
  useEffect(() => () => pendingRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  const flash = (msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 3500);
  };

  const onChangeText = (value: string) => {
    if (hasEmoji(value)) {
      value = stripEmoji(value);
      flash("이모지는 쓸 수 없어요. 글자와 기호로 적어 주세요.");
    }
    if (value.length > CHAT_BODY_MAX) {
      value = value.slice(0, CHAT_BODY_MAX);
      flash(`한 번에 ${CHAT_BODY_MAX}자까지 보낼 수 있어요.`);
    }
    setText(value);
  };

  const onPickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError("");
    const room = CHAT_PHOTOS_PER_MESSAGE - pending.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    if (files.length > room) flash(`사진은 한 번에 ${CHAT_PHOTOS_PER_MESSAGE}장까지 보낼 수 있어요.`);
    setPreparing(true);
    const added: Pending[] = [];
    for (const f of picked) {
      try {
        const blob = await compressPhoto(f);
        added.push({ id: `${Date.now()}-${Math.random()}`, blob, preview: URL.createObjectURL(blob) });
      } catch (e) {
        setError(e instanceof PhotoError ? e.message : "사진을 준비하지 못했어요.");
      }
    }
    setPending((prev) => [...prev, ...added].slice(0, CHAT_PHOTOS_PER_MESSAGE));
    setPreparing(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  const removePending = (id: string) => {
    setPending((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((p) => p.id !== id);
    });
  };

  const canSend = !sending && !preparing && (text.trim().length > 0 || pending.length > 0);

  const onSend = async () => {
    if (!canSend) return;
    const body = text;
    const photos = pending;
    setSending(true);
    setError("");
    // 입력칸은 바로 비우고 말풍선을 먼저 띄운다 — 실패하면 글과 사진을 그대로 되돌려 놓는다
    setOutbox({ body: body.trim(), previews: photos.map((p) => p.preview) });
    setText("");
    setPending([]);
    try {
      const paths: string[] = [];
      if (photos.length > 0) {
        const slotRes = await api.requestSlots(photos.length);
        if (!slotRes.ok) throw new Error(slotRes.message);
        const supabase = createClient();
        // 사진은 한꺼번에 올린다(차례로 올리면 장수만큼 기다린다)
        const ups = await Promise.all(
          photos.map((p, i) =>
            supabase.storage
              .from(CHAT_BUCKET)
              .uploadToSignedUrl(slotRes.slots[i].path, slotRes.slots[i].token, p.blob, { contentType: "image/jpeg" })
          )
        );
        if (ups.some((u) => u.error)) throw new Error("사진을 올리지 못했어요. 잠시 후 다시 보내 주세요.");
        paths.push(...slotRes.slots.slice(0, photos.length).map((s) => s.path));
      }
      const res = await api.send(body, paths);
      if (!res.ok) throw new Error(res.message);
      merge([res.message]);
      photos.forEach((p) => URL.revokeObjectURL(p.preview));
      if (viewer === "admin" && status === "closed") {
        setStatus("open");
        onStatus?.("open");
      }
    } catch (e) {
      setText((cur) => (cur ? cur : body));
      setPending((cur) => (cur.length ? cur : photos));
      setError(e instanceof Error ? e.message : "보내지 못했어요.");
    } finally {
      setOutbox(null);
      setSending(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    const touchOnly = typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
    if (touchOnly) return; // 폰에서는 줄바꿈
    e.preventDefault();
    onSend();
  };

  const inputLocked = viewer === "user" && status === "closed";

  return (
    <div className="flex flex-col" style={{ border: "1px solid #D4CFC1", backgroundColor: "#F7F5F0" }}>
      {header && (
        <div className="px-4 md:px-5 py-3" data-clarity-mask="True" style={{ borderBottom: "1px solid #D4CFC1", backgroundColor: "#F0EEE9" }}>
          {header}
        </div>
      )}

      <div
        ref={listRef}
        role="log"
        aria-live="polite"
        aria-label="대화 내용"
        /* 처리방침 제10조: 문의 내용은 행동 분석(Clarity) 녹화에서 가린다 — 메시지 본문·사진 임시 주소 */
        data-clarity-mask="True"
        className="overflow-y-auto px-3 md:px-5 py-4 space-y-4"
        style={{ height: "min(58vh, 560px)", minHeight: 280 }}
      >
        {!loaded && (
          <p className="text-sm text-center pt-10" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>
            대화를 불러오는 중…
          </p>
        )}
        {loaded && messages.length === 0 && !error && (
          <p className="text-sm text-center pt-10 leading-relaxed" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>
            {viewer === "user"
              ? "궁금하신 것을 편하게 적어 주세요. 사진도 함께 보낼 수 있어요."
              : "아직 메시지가 없습니다."}
          </p>
        )}
        {messages.map((m) => {
          const mine = m.sender === viewer;
          return (
            <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
              {!mine && (
                <span className="text-[11px] mb-1" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>
                  {otherLabel}
                </span>
              )}
              <div
                className="max-w-[85%] md:max-w-[75%] px-4 py-2.5"
                style={{
                  backgroundColor: mine ? "#0B5563" : "#E6E1D6",
                  color: mine ? "#F0EEE9" : "#2B211C",
                  fontFamily: "var(--font-noto-sans-kr)",
                }}
              >
                {m.body && (
                  <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{m.body}</p>
                )}
                {m.photos.length > 0 && (
                  <div className={`grid gap-1.5 ${m.body ? "mt-2" : ""} ${m.photos.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                    {m.photos.map((p) =>
                      p.url ? (
                        <a key={p.path} href={p.url} target="_blank" rel="noopener noreferrer" className="block">
                          {/* 비공개 보관함의 1시간짜리 임시 주소라 next/image 최적화를 태우지 않는다 */}
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={p.url}
                            alt="첨부 사진"
                            className="w-full object-cover"
                            style={{ maxHeight: 240, minWidth: 96 }}
                            loading="lazy"
                          />
                        </a>
                      ) : (
                        <span key={p.path} className="text-xs" style={{ opacity: 0.8 }}>
                          사진을 불러오지 못했어요
                        </span>
                      )
                    )}
                  </div>
                )}
              </div>
              <span className="text-[11px] mt-1" style={{ color: "#6B5C50", fontFamily: "var(--font-noto-sans-kr)" }}>
                {formatChatTime(m.createdAt)}
              </span>
            </div>
          );
        })}
        {outbox && (
          <div className="flex flex-col items-end" aria-busy="true">
            <div
              className="max-w-[85%] md:max-w-[75%] px-4 py-2.5"
              style={{ backgroundColor: "#0B5563", color: "#F0EEE9", fontFamily: "var(--font-noto-sans-kr)", opacity: 0.7 }}
            >
              {outbox.body && <p className="text-[15px] leading-relaxed whitespace-pre-wrap break-words">{outbox.body}</p>}
              {outbox.previews.length > 0 && (
                <div className={`grid gap-1.5 ${outbox.body ? "mt-2" : ""} ${outbox.previews.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                  {outbox.previews.map((src) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={src} src={src} alt="보내는 사진" className="w-full object-cover" style={{ maxHeight: 240, minWidth: 96 }} />
                  ))}
                </div>
              )}
            </div>
            <span className="text-[11px] mt-1" style={{ color: "#6B5C50", fontFamily: "var(--font-noto-sans-kr)" }}>
              보내는 중…
            </span>
          </div>
        )}
      </div>

      {inputLocked ? (
        <div className="px-4 md:px-5 py-4 text-sm leading-relaxed" style={{ borderTop: "1px solid #D4CFC1", color: "#4A3B33", fontFamily: "var(--font-noto-sans-kr)" }}>
          {closedNote ?? "이 문의는 닫혔습니다."}
        </div>
      ) : (
        <div className="px-3 md:px-5 py-3" style={{ borderTop: "1px solid #D4CFC1", backgroundColor: "#F0EEE9" }}>
          {pending.length > 0 && (
            <div className="flex gap-2 mb-2">
              {pending.map((p) => (
                <div key={p.id} className="relative w-16 h-16 shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.preview} alt="보낼 사진" className="w-16 h-16 object-cover" />
                  <button
                    type="button"
                    onClick={() => removePending(p.id)}
                    aria-label="이 사진 빼기"
                    className="absolute -top-2 -right-2 w-6 h-6 flex items-center justify-center text-xs"
                    style={{ backgroundColor: "#2B211C", color: "#F0EEE9", borderRadius: "50%" }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={preparing || sending || pending.length >= CHAT_PHOTOS_PER_MESSAGE}
              aria-label={`사진 첨부 (최대 ${CHAT_PHOTOS_PER_MESSAGE}장)`}
              title={`사진 첨부 (최대 ${CHAT_PHOTOS_PER_MESSAGE}장)`}
              className="shrink-0 w-11 h-11 flex items-center justify-center"
              style={{
                border: "1px solid #D4CFC1",
                backgroundColor: "#F7F5F0",
                color: "#0B5563",
                opacity: preparing || sending || pending.length >= CHAT_PHOTOS_PER_MESSAGE ? 0.5 : 1,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="1" />
                <circle cx="9" cy="10" r="1.6" />
                <path d="M21 16l-5-5-9 8" />
              </svg>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => onPickFiles(e.target.files)}
            />
            <textarea
              value={text}
              onChange={(e) => onChangeText(e.target.value)}
              onKeyDown={onKeyDown}
              rows={2}
              placeholder={viewer === "user" ? "메시지를 적어 주세요 (글자·기호만)" : "답변을 적어 주세요"}
              aria-label="메시지 입력"
              className="flex-1 min-w-0 px-3 py-2.5 text-base outline-none resize-none"
              style={{
                fontFamily: "var(--font-noto-sans-kr)",
                backgroundColor: "#FFFFFF",
                color: "#2B211C",
                border: "1px solid #D4CFC1",
                maxHeight: 160,
              }}
              data-clarity-mask="True"
            />
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              className="shrink-0 h-11 px-4 text-sm"
              style={{
                fontFamily: "var(--font-noto-sans-kr)",
                backgroundColor: canSend ? "#0B5563" : "#8A7D72",
                color: "#F0EEE9",
                cursor: canSend ? "pointer" : "not-allowed",
              }}
            >
              보내기
            </button>
          </div>

          <div className="min-h-[1.25rem] mt-1.5" aria-live="polite">
            {preparing && (
              <p className="text-xs" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>사진을 준비하는 중…</p>
            )}
            {notice && (
              <p className="text-xs" style={{ color: "#5C2A42", fontFamily: "var(--font-noto-sans-kr)" }}>{notice}</p>
            )}
            {error && (
              <p className="text-xs" style={{ color: "#A63D2F", fontFamily: "var(--font-noto-sans-kr)" }}>{error}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
