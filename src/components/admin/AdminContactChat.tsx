"use client";

/**
 * 관리자 — 문의 채팅함. 2026-12-14 신설. /admin 「문의 확인」 탭 맨 위에 들어간다.
 * 왼쪽(폰은 위) 대화 목록 · 오른쪽(폰은 아래) 대화창. 메일 알림 링크(?thread=<id>)로 오면 그 대화를 바로 연다.
 * 목록은 20초마다 새로 받는다(새 문의·안 읽음 수). 대화창 안의 새 메시지는 ChatRoom이 따로 확인한다.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import ChatRoom, { type ChatApi } from "@/components/contact/ChatRoom";
import {
  adminGetContactThread,
  adminListContactThreads,
  adminRequestContactUploadSlots,
  adminSendContactMessage,
  adminSetContactThreadStatus,
  type AdminThreadSummary,
} from "@/app/actions/adminContactChat";
import { formatChatTime } from "@/lib/contactChat/shared";

const LIST_REFRESH_MS = 20000;

export default function AdminContactChat({ onUnreadCount }: { onUnreadCount?: (n: number) => void }) {
  const [threads, setThreads] = useState<AdminThreadSummary[]>([]);
  const [listError, setListError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "closed" | "all">("open");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await adminListContactThreads();
    if (res.ok) {
      setThreads(res.threads);
      setListError("");
      onUnreadCount?.(res.threads.filter((t) => t.unread).length);
    } else {
      setListError(res.message);
    }
    setLoaded(true);
  }, [onUnreadCount]);

  useEffect(() => {
    // 메일 알림 링크 ?thread=<id> — 주소창(외부 값)을 한 번 읽는 동기화
    const fromUrl = new URLSearchParams(window.location.search).get("thread");
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fromUrl && /^[0-9a-f-]{36}$/.test(fromUrl)) setSelectedId(fromUrl);
    refresh();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, LIST_REFRESH_MS);
    return () => clearInterval(id);
  }, [refresh]);

  const selected = threads.find((t) => t.id === selectedId) ?? null;
  const shown = threads.filter((t) => filter === "all" || t.status === filter);
  const unread = threads.filter((t) => t.unread).length;

  const api: ChatApi | null = useMemo(() => {
    if (!selectedId) return null;
    return {
      load: async (afterId) => {
        const res = await adminGetContactThread(selectedId, afterId);
        if (!res.ok) return res;
        // 열어서 읽었으니 목록의 「안 읽음」도 바로 지운다
        setThreads((prev) =>
          prev.some((t) => t.id === selectedId && t.unread)
            ? prev.map((t) => (t.id === selectedId ? { ...t, unread: false } : t))
            : prev
        );
        return { ok: true as const, messages: res.messages, status: res.thread.status };
      },
      requestSlots: (count) => adminRequestContactUploadSlots(selectedId, count),
      send: async (body, paths) => {
        const res = await adminSendContactMessage(selectedId, body, paths);
        if (res.ok) refresh();
        return res;
      },
    };
  }, [selectedId, refresh]);

  const toggleStatus = async () => {
    if (!selected) return;
    setBusy(true);
    const next = selected.status === "open" ? "closed" : "open";
    const res = await adminSetContactThreadStatus(selected.id, next);
    setBusy(false);
    if (!res.ok) {
      alert(res.message ?? "바꾸지 못했습니다.");
      return;
    }
    setThreads((prev) => prev.map((t) => (t.id === selected.id ? { ...t, status: next } : t)));
  };

  if (loaded && listError) {
    return (
      <div className="p-5 text-sm" style={{ border: "1px solid #D4CFC1", color: "#A63D2F", fontFamily: "var(--font-noto-sans-kr)" }}>
        채팅 문의를 불러오지 못했습니다 — {listError}
      </div>
    );
  }

  return (
    /* 문의자 이름·이메일·대화가 보이는 자리 — 행동 분석(Clarity) 녹화에서 통째로 가린다 */
    <section className="space-y-3" data-clarity-mask="True">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#2B211C" }}>
          채팅 문의{unread > 0 ? ` · 안 읽음 ${unread}` : ""}
        </h2>
        <div className="flex gap-1.5">
          {([
            ["open", "진행 중"],
            ["closed", "닫힘"],
            ["all", "전체"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className="px-3 py-1.5 text-xs"
              style={{
                fontFamily: "var(--font-noto-sans-kr)",
                backgroundColor: filter === key ? "#0B5563" : "transparent",
                color: filter === key ? "#F0EEE9" : "#0B5563",
                border: `1px solid ${filter === key ? "#0B5563" : "#D4CFC1"}`,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4">
        {/* 목록 */}
        <div className="overflow-y-auto" style={{ border: "1px solid #D4CFC1", maxHeight: 640, backgroundColor: "#F7F5F0" }}>
          {!loaded && <p className="p-4 text-sm" style={{ color: "#5A4A3E" }}>불러오는 중…</p>}
          {loaded && shown.length === 0 && (
            <p className="p-4 text-sm" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>
              {filter === "open" ? "진행 중인 채팅 문의가 없습니다." : "해당하는 문의가 없습니다."}
            </p>
          )}
          <ul>
            {shown.map((t) => {
              const active = t.id === selectedId;
              return (
                <li key={t.id} style={{ borderBottom: "1px solid #E6E1D6" }}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className="w-full text-left px-4 py-3"
                    style={{ backgroundColor: active ? "#E6E1D6" : "transparent", fontFamily: "var(--font-noto-sans-kr)" }}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate" style={{ color: "#2B211C" }}>
                        {t.name}
                        <span className="ml-1.5 text-[11px] font-normal" style={{ color: "#6B5C50" }}>
                          {t.isMember ? "회원" : "비회원"}
                        </span>
                      </span>
                      {t.unread && (
                        <span className="text-[11px] px-1.5 py-0.5 shrink-0" style={{ backgroundColor: "#5C2A42", color: "#F0EEE9" }}>
                          새 메시지
                        </span>
                      )}
                    </span>
                    <span className="block text-xs mt-1 truncate" style={{ color: "#4A3B33" }}>
                      {t.category}
                    </span>
                    <span className="block text-[11px] mt-0.5" style={{ color: "#6B5C50" }}>
                      {t.lastMessageAt ? formatChatTime(t.lastMessageAt) : formatChatTime(t.createdAt)}
                      {t.status === "closed" ? " · 닫힘" : t.lastSender === "admin" ? (t.userRead ? " · 답변 읽음" : " · 답변함") : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* 대화창 */}
        <div>
          {api && selectedId ? (
            <ChatRoom
              key={selectedId}
              api={api}
              viewer="admin"
              otherLabel={selected?.name ?? "문의자"}
              threadKey={selectedId}
              header={
                <div className="flex flex-wrap items-start justify-between gap-3" style={{ fontFamily: "var(--font-noto-sans-kr)" }}>
                  <div className="min-w-0 text-sm" style={{ color: "#2B211C" }}>
                    <p className="font-semibold">
                      {selected?.name ?? "…"} <span className="font-normal text-xs" style={{ color: "#6B5C50" }}>{selected?.isMember ? "회원" : "비회원"}</span>
                    </p>
                    <p className="text-xs mt-0.5 break-all" style={{ color: "#4A3B33" }}>
                      {selected?.category} · <a href={`mailto:${selected?.email ?? ""}`} className="underline">{selected?.email}</a>
                      {selected?.phone ? ` · ${selected.phone}` : ""}
                    </p>
                  </div>
                  {selected && (
                    <button
                      type="button"
                      onClick={toggleStatus}
                      disabled={busy}
                      className="px-3 py-1.5 text-xs shrink-0"
                      style={{ border: "1px solid #0B5563", color: "#0B5563", backgroundColor: "transparent" }}
                    >
                      {selected.status === "open" ? "대화 닫기" : "다시 열기"}
                    </button>
                  )}
                </div>
              }
              onStatus={(s) => setThreads((prev) => prev.map((t) => (t.id === selectedId && t.status !== s ? { ...t, status: s } : t)))}
            />
          ) : (
            <div className="h-full min-h-[200px] flex items-center justify-center text-sm p-6 text-center" style={{ border: "1px dashed #D4CFC1", color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>
              왼쪽에서 대화를 고르세요. 답을 보내면 문의자에게 메일로 알림이 갑니다(5분 안에 이어 보낸 답은 한 통으로).
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
