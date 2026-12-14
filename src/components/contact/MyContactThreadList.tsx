"use client";

/**
 * 내 문의 목록 — 1:1 문의 페이지와 마이페이지 「내 문의」 탭이 함께 쓴다. 2026-12-14 신설.
 * 누르면 /muol/contact#t=<열쇠> 로 대화가 열린다. 같은 페이지 안이면 onOpen으로 바로 바꾼다
 * (# 뒤만 바뀌는 이동은 페이지가 다시 그려지지 않기 때문).
 */

import Link from "next/link";
import { formatChatTime, type ChatThreadSummary } from "@/lib/contactChat/shared";

export default function MyContactThreadList({
  threads,
  onOpen,
}: {
  threads: ChatThreadSummary[];
  onOpen?: (token: string) => void;
}) {
  if (threads.length === 0) return null;
  return (
    <ul className="divide-y" style={{ borderTop: "1px solid #D4CFC1", borderBottom: "1px solid #D4CFC1" }}>
      {threads.map((t) => (
        <li key={t.token} style={{ borderColor: "#D4CFC1" }}>
          <Link
            href={`/muol/contact#t=${t.token}`}
            onClick={(e) => {
              if (onOpen) {
                e.preventDefault();
                onOpen(t.token);
              }
            }}
            className="flex items-center justify-between gap-3 py-3.5 px-1 transition-opacity hover:opacity-75"
          >
            <span className="min-w-0">
              <span className="block text-[15px] truncate" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#2B211C" }}>
                {t.category}
              </span>
              <span className="block text-xs mt-0.5" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#6B5C50" }}>
                {formatChatTime(t.lastMessageAt ?? t.createdAt)} · {t.status === "closed" ? "닫힘" : "진행 중"}
              </span>
            </span>
            <span className="shrink-0 flex items-center gap-2">
              {t.unread && (
                <span className="text-[11px] px-2 py-0.5" style={{ backgroundColor: "#5C2A42", color: "#F0EEE9", fontFamily: "var(--font-noto-sans-kr)" }}>
                  새 답변
                </span>
              )}
              <span aria-hidden="true" style={{ color: "#0B5563" }}>→</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
