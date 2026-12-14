"use client";

/** 마이페이지 「내 문의」 탭 — 내 계정으로 연 채팅 문의 목록. 2026-12-14 신설. */

import Link from "next/link";
import { useEffect, useState } from "react";
import MyContactThreadList from "@/components/contact/MyContactThreadList";
import { listMyContactThreads } from "@/app/actions/contactChat";
import type { ChatThreadSummary } from "@/lib/contactChat/shared";

export default function MyInquiriesPanel() {
  const [threads, setThreads] = useState<ChatThreadSummary[] | null>(null);

  useEffect(() => {
    listMyContactThreads([])
      .then(setThreads)
      .catch(() => setThreads([]));
  }, []);

  if (threads === null) {
    return <p className="text-sm" style={{ color: "#5A4A3E", fontFamily: "var(--font-noto-sans-kr)" }}>불러오는 중…</p>;
  }

  return (
    <div className="space-y-6">
      {threads.length > 0 ? (
        <MyContactThreadList threads={threads} />
      ) : (
        <p className="text-sm leading-relaxed" style={{ color: "#4A3B33", fontFamily: "var(--font-noto-sans-kr)" }}>
          아직 남기신 문의가 없습니다.
        </p>
      )}
      <Link
        href="/muol/contact"
        className="inline-block px-6 py-3 text-sm transition-opacity hover:opacity-85"
        style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#0B5563", color: "#F0EEE9" }}
      >
        새 문의 시작하기
      </Link>
    </div>
  );
}
