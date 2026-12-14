"use client";

/**
 * 1:1 문의 — 2026-12-14 사이트 안 채팅으로 전환.
 *
 * 사장님: 「문의 사항으로 불편함을 겪기도 했고, 즉각적인 대응이 불가능하다는 점을 느꼈다」.
 *   예전: 양식 한 번 제출 → 운영자가 메일로 따로 회신 → 오가는 대화가 사이트 밖으로 흩어졌다.
 *   지금: 문의 한 건 = 대화방 하나. 운영자에게는 새 메시지마다 메일 알림, 문의자에게는 답이 오면 메일 알림.
 * 누구나 쓸 수 있다(사장님 결정) — 회원은 계정으로, 비회원은 이름·이메일·동의 후 시작.
 * 비회원의 대화는 서버가 만든 열쇠로만 열린다: 주소 #t=<열쇠>(메일 링크) + 이 브라우저 기억(localStorage).
 * 지난 양식 문의(contacts 표)는 그대로 두고 관리자 화면에서 계속 볼 수 있다.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import ChatRoom, { type ChatApi } from "@/components/contact/ChatRoom";
import MyContactThreadList from "@/components/contact/MyContactThreadList";
import {
  getContactPrefill,
  getContactThread,
  listMyContactThreads,
  requestContactUploadSlots,
  sendContactMessage,
  startContactThread,
} from "@/app/actions/contactChat";
import { CONTACT_CATEGORIES, CONTACT_TYPE_PARAM, type ContactCategory } from "@/lib/constants";
import {
  ACCESS_TOKEN_PATTERN,
  LOCAL_TOKENS_KEY,
  hasEmoji,
  stripEmoji,
  type ChatThreadSummary,
} from "@/lib/contactChat/shared";

function readLocalTokens(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_TOKENS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((t) => typeof t === "string" && ACCESS_TOKEN_PATTERN.test(t)) : [];
  } catch {
    return [];
  }
}
function writeLocalTokens(tokens: string[]) {
  try {
    localStorage.setItem(LOCAL_TOKENS_KEY, JSON.stringify(tokens.slice(0, 20)));
  } catch {
    // 저장소를 막아 둔 브라우저 — 메일 링크로 돌아오면 된다
  }
}
function tokenFromHash(): string | null {
  const m = window.location.hash.match(/[#&]t=([A-Za-z0-9_-]{32})/);
  return m ? m[1] : null;
}

const LABEL = "block text-xs tracking-wider uppercase mb-2";
const LABEL_STYLE = { fontFamily: "var(--font-inter)", color: "#5A4A3E" } as const;
const INPUT_STYLE = {
  fontFamily: "var(--font-noto-sans-kr)",
  backgroundColor: "#E6E1D6",
  color: "#4A3B33",
  border: "1px solid transparent",
} as const;

export default function ContactPage() {
  const [token, setToken] = useState<string | null>(null);
  const [threadInfo, setThreadInfo] = useState<{ category: string } | null>(null);
  const [threadStatus, setThreadStatus] = useState<"open" | "closed">("open");
  const [myThreads, setMyThreads] = useState<ChatThreadSummary[]>([]);
  const [prefill, setPrefill] = useState<{ isMember: boolean; name: string; email: string } | null>(null);
  const [ready, setReady] = useState(false);

  const [form, setForm] = useState<{ name: string; email: string; phone: string; category: ContactCategory | ""; website: string }>({
    name: "",
    email: "",
    phone: "",
    category: "",
    website: "",
  });
  const [privacyAgreed, setPrivacyAgreed] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [linkError, setLinkError] = useState("");

  const refreshList = useCallback(async () => {
    try {
      setMyThreads(await listMyContactThreads(readLocalTokens()));
    } catch {
      // 목록은 없어도 문의는 된다
    }
  }, []);

  // 처음 열 때 — 주소의 열쇠·문의 유형 미리 고르기·회원 정보·내 문의 목록
  // 주소창·저장소(외부 값)를 한 번 읽어 맞추는 동기화라 effect가 맞는 자리다.
  useEffect(() => {
    const t = tokenFromHash();
    if (t) {
      writeLocalTokens([t, ...readLocalTokens().filter((x) => x !== t)]);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(t);
    }
    const key = new URLSearchParams(window.location.search).get("type");
    const preset = key ? CONTACT_TYPE_PARAM[key] : undefined;
    if (preset) setForm((f) => (f.category ? f : { ...f, category: preset }));

    getContactPrefill()
      .then((p) => {
        setPrefill(p);
        if (p.isMember) setForm((f) => ({ ...f, name: f.name || p.name, email: p.email }));
      })
      .catch(() => setPrefill({ isMember: false, name: "", email: "" }))
      .finally(() => setReady(true));
    refreshList();

    const onHash = () => setToken(tokenFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [refreshList]);

  const openThread = (t: string) => {
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}#t=${t}`);
    setThreadInfo(null);
    setLinkError("");
    setToken(t);
    window.scrollTo({ top: 0 });
  };
  const backToList = () => {
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    setToken(null);
    setThreadInfo(null);
    setError("");
    setLinkError("");
    refreshList();
  };

  const api: ChatApi | null = useMemo(() => {
    if (!token) return null;
    return {
      load: async (afterId) => {
        const res = await getContactThread(token, afterId);
        if (!res.ok) return res;
        const category = res.thread.category;
        setThreadInfo((prev) => (prev?.category === category ? prev : { category }));
        return { ok: true as const, messages: res.messages, status: res.thread.status };
      },
      requestSlots: (count) => requestContactUploadSlots(token, count),
      send: (body, paths) => sendContactMessage(token, body, paths),
    };
  }, [token]);

  const onStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!form.category) return setError("문의 유형을 골라 주세요.");
    if (!privacyAgreed) return setError("만 14세 이상 확인과 개인정보 수집·이용에 동의해 주세요.");
    setStarting(true);
    const res = await startContactThread({ ...form, privacyAgreed });
    setStarting(false);
    if (!res.ok) return setError(res.message);
    writeLocalTokens([res.token, ...readLocalTokens()]);
    openThread(res.token);
  };

  const field = (key: "name" | "phone" | "email", value: string) => {
    setForm((f) => ({ ...f, [key]: hasEmoji(value) ? stripEmoji(value) : value }));
  };

  return (
    <div className="pt-24 md:pt-36 min-h-screen px-6 md:px-12 lg:px-20 py-20" style={{ backgroundColor: "#F0EEE9" }}>
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="mb-10">
          <p className="text-xs tracking-[0.3em] uppercase mb-4" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
            1:1 Contact
          </p>
          {/* 2026-08-03 색 위계 B안 — 대제목은 먹빛(#2B211C). 청록은 아래 버튼·링크 전담. */}
          <h1 className="text-4xl md:text-5xl font-bold mb-4" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#2B211C" }}>
            1:1 문의
          </h1>
          <p className="text-sm leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
            사이트 안에서 운영자와 바로 대화를 주고받습니다. 글과 사진을 보낼 수 있어요.
          </p>
        </div>

        {/* 회신 안내 (SLA) */}
        <div className="mb-6 p-5" style={{ backgroundColor: "#F0EEE9", border: "1px solid #D4CFC1" }}>
          <p className="text-xs tracking-wider uppercase mb-2" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
            회신 안내
          </p>
          <p className="text-sm leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
            보내주신 문의는 영업일 기준 3일 안에 운영자가 직접 회신드립니다. 답이 오면 메일로 알려 드립니다.
            <br />
            운영자 1인 구조 특성상 야간·주말·공휴일은 다음 영업일에 순차로 처리됩니다.
          </p>
        </div>

        {token && api ? (
          /* ── 대화 ── */
          <div className="space-y-4">
            <button
              type="button"
              onClick={backToList}
              className="text-sm transition-opacity hover:opacity-75"
              style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563" }}
            >
              ← 내 문의 목록 · 새 문의
            </button>
            <ChatRoom
              key={token}
              api={api}
              viewer="user"
              otherLabel="사유유사"
              threadKey={token}
              onStatus={setThreadStatus}
              onLoadError={(message) => {
                // 열 수 없는 대화(지워졌거나 잘못된 링크) — 이 브라우저 기억에서 빼고, 목록 화면에서 이유를 보여 준다
                writeLocalTokens(readLocalTokens().filter((x) => x !== token));
                backToList();
                setLinkError(message);
              }}
              header={
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm truncate" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#2B211C" }}>
                    {threadInfo?.category ?? "문의"}
                  </p>
                  <span className="text-xs shrink-0" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                    {threadStatus === "closed" ? "닫힌 문의" : "진행 중"}
                  </span>
                </div>
              }
              closedNote={
                <>
                  운영자가 이 문의를 마쳤습니다. 더 여쭐 것이 있으면{" "}
                  <button type="button" onClick={backToList} className="underline" style={{ color: "#0B5563" }}>
                    새 문의
                  </button>
                  로 남겨 주세요.
                </>
              }
            />
            <p className="text-xs leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
              글자·숫자·기호만 보낼 수 있고 이모지는 빠집니다. 사진은 한 번에 3장까지, 보내기 전에 크기를 줄이고 위치정보를 지웁니다.
              {!prefill?.isMember && " 첫 메시지를 보내면 이 대화로 돌아오는 링크를 메일로 보내 드립니다."}
            </p>
          </div>
        ) : (
          <>
            {linkError && (
              <p className="mb-8 p-4 text-sm leading-relaxed" role="alert" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#A63D2F", border: "1px solid #E6C9C4" }}>
                {linkError} 아래에서 새 문의를 시작하실 수도 있어요.
              </p>
            )}

            {/* 내 문의 목록 */}
            {myThreads.length > 0 && (
              <div className="mb-10">
                <p className="text-xs tracking-wider uppercase mb-3" style={LABEL_STYLE}>
                  내 문의
                </p>
                <MyContactThreadList threads={myThreads} onOpen={openThread} />
              </div>
            )}

            {/* FAQ 안내 배너 */}
            <div className="mb-10 p-5 flex items-center justify-between gap-4 flex-wrap" style={{ backgroundColor: "#E6E1D6" }}>
              <div className="flex-1 min-w-0">
                <p className="text-xs tracking-wider uppercase mb-1" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                  먼저 확인해보세요
                </p>
                <p className="text-sm leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                  자주 묻는 질문에 답변이 있을 수 있습니다. 빠른 해결을 위해 FAQ를 먼저 살펴보세요.
                </p>
              </div>
              <Link
                href="/muol/faq"
                className="px-4 py-2 text-xs tracking-wider transition-colors shrink-0"
                style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#0B5563", color: "#F0EEE9" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#2C7384")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "#0B5563")}
              >
                FAQ 보기 →
              </Link>
            </div>

            {/* 새 문의 시작
                입력칸 글자는 반드시 text-base(16px) 이상 — iOS Safari는 16px 미만 입력창을 누르면 화면을 확대한다. */}
            <form onSubmit={onStart} className="space-y-8" data-clarity-mask="True">
              <p className="text-lg" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#2B211C" }}>
                새 문의 시작하기
              </p>

              {/* 문의 유형 */}
              <div>
                <label className="block text-xs tracking-wider uppercase mb-3" style={LABEL_STYLE}>
                  문의 유형 *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {CONTACT_CATEGORIES.map((c) => {
                    const isActive = form.category === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setForm({ ...form, category: c })}
                        aria-pressed={isActive}
                        className="px-3 py-3 text-xs tracking-wide transition-colors"
                        style={{
                          fontFamily: "var(--font-noto-sans-kr)",
                          backgroundColor: isActive ? "#0B5563" : "transparent",
                          color: isActive ? "#F0EEE9" : "#0B5563",
                          border: `1px solid ${isActive ? "#0B5563" : "#D4CFC1"}`,
                        }}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div>
                  <label htmlFor="contact-name" className={LABEL} style={LABEL_STYLE}>이름 *</label>
                  <input
                    id="contact-name"
                    type="text"
                    value={form.name}
                    onChange={(e) => field("name", e.target.value)}
                    required
                    maxLength={50}
                    autoComplete="name"
                    className="w-full px-4 py-3 text-base outline-none"
                    style={INPUT_STYLE}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "#0B5563")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "transparent")}
                  />
                </div>
                <div>
                  <label htmlFor="contact-phone" className={LABEL} style={LABEL_STYLE}>연락처</label>
                  <input
                    id="contact-phone"
                    type="tel"
                    value={form.phone}
                    onChange={(e) => field("phone", e.target.value)}
                    maxLength={30}
                    autoComplete="tel"
                    className="w-full px-4 py-3 text-base outline-none"
                    style={INPUT_STYLE}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "#0B5563")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "transparent")}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="contact-email" className={LABEL} style={LABEL_STYLE}>
                  답변 받을 이메일 *
                </label>
                <input
                  id="contact-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => field("email", e.target.value)}
                  required
                  readOnly={!!prefill?.isMember}
                  autoComplete="email"
                  className="w-full px-4 py-3 text-base outline-none"
                  style={{ ...INPUT_STYLE, opacity: prefill?.isMember ? 0.75 : 1 }}
                  onFocus={(e) => (e.currentTarget.style.borderColor = "#0B5563")}
                  onBlur={(e) => (e.currentTarget.style.borderColor = "transparent")}
                />
                {prefill?.isMember && (
                  <p className="text-xs mt-2" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                    로그인한 계정의 이메일로 답변 알림을 보내 드립니다. 지난 대화는 마이페이지에서도 볼 수 있어요.
                  </p>
                )}
              </div>

              {/* 사람 눈에는 보이지 않는 칸 — 자동 등록기만 채운다 */}
              <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}>
                <label>
                  웹사이트
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={form.website}
                    onChange={(e) => setForm({ ...form, website: e.target.value })}
                  />
                </label>
              </div>

              {/* 개인정보 수집·이용 동의 (필수) */}
              <div className="pt-2" style={{ borderTop: "1px solid #D4CFC1" }}>
                <label className="flex items-start gap-2.5 cursor-pointer select-none pt-4">
                  <span
                    className="w-5 h-5 shrink-0 flex items-center justify-center transition-colors mt-0.5"
                    style={{
                      backgroundColor: privacyAgreed ? "#0B5563" : "transparent",
                      border: `1.5px solid ${privacyAgreed ? "#0B5563" : "#5A4A3E"}`,
                    }}
                  >
                    {privacyAgreed && (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#F0EEE9" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </span>
                  <input type="checkbox" checked={privacyAgreed} onChange={() => setPrivacyAgreed((v) => !v)} className="sr-only" />
                  <span className="text-xs leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                    <span style={{ color: "#A63D2F", marginRight: "4px" }}>[필수]</span>
                    만 14세 이상이며, 개인정보 수집·이용에 동의합니다.
                    <br />
                    수집 항목: 이름·이메일·문의 유형·대화 내용(필수), 연락처·첨부 사진(선택), 회원이면 회원 계정 연결 /
                    이용 목적: 문의 접수·답변과 답변 알림 메일 발송 / 보유 기간: 대화 기록은 접수 후 3년, 첨부 사진은 문의가 끝난 뒤
                    1년(끝나지 않은 문의는 접수 후 3년)이 지나면 자동 삭제
                    <br />
                    <span style={{ color: "#5A4A3E" }}>
                      동의를 거부하실 수 있으며, 이 경우 문의 접수가 어렵습니다. 만 14세 미만이시면 보호자께서 대신 문의해 주세요.
                    </span>{" "}
                    <Link href="/privacy" target="_blank" className="underline" style={{ color: "#0B5563" }}>
                      자세히
                    </Link>
                  </span>
                </label>
              </div>

              {error && (
                <p className="text-xs" role="alert" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#C0392B" }}>
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={starting || !privacyAgreed || !ready}
                className="px-10 py-3 text-sm tracking-wider transition-colors"
                style={{
                  fontFamily: "var(--font-noto-sans-kr)",
                  backgroundColor: starting || !privacyAgreed ? "#5A4A3E" : "#0B5563",
                  color: "#F0EEE9",
                  cursor: starting || !privacyAgreed ? "not-allowed" : "pointer",
                }}
              >
                {starting ? "여는 중..." : "대화 시작하기"}
              </button>
            </form>
          </>
        )}

        <div className="mt-16 pt-8 space-y-4" style={{ borderTop: "1px solid #D4CFC1" }}>
          <p className="text-xs tracking-[0.2em] uppercase" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
            Other Channels
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { href: "mailto:syusflux@gmail.com", label: "Email", text: "syusflux@gmail.com", external: false },
              { href: "https://pf.kakao.com/_xkPVTX", label: "KakaoTalk", text: "사유유사 SYUS 채널 →", external: true },
              { href: "https://www.instagram.com/syus_official", label: "Instagram", text: "@syus_official →", external: true },
            ].map((c) => (
              <a
                key={c.label}
                href={c.href}
                {...(c.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="block p-4 transition-colors"
                style={{ backgroundColor: "#E6E1D6" }}
                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#D4CFC1")}
                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "#E6E1D6")}
              >
                <p className="text-xs tracking-wider uppercase mb-1" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                  {c.label}
                </p>
                <p className="text-sm break-all" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563" }}>
                  {c.text}
                </p>
              </a>
            ))}
          </div>
          <p className="text-xs leading-relaxed" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
            카카오톡 채널과 인스타그램 DM도 1~2일 이내에 답변드리겠습니다.
          </p>
        </div>
      </div>
    </div>
  );
}
