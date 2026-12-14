"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import PageLoader from "@/components/PageLoader";
import AdminStats from "@/components/AdminStats";
import AdMediaKit from "@/components/AdMediaKit";
import { CONTACT_CATEGORIES } from "@/lib/constants";
import { adminDeleteReview, adminUpdateReviewStatus, adminBanUser } from "@/app/actions/reviews";
import {
  approvePerformerApplication as approvePerformerAction,
  rejectPerformerApplication as rejectPerformerAction,
} from "@/app/actions/performer";
import AdminReservationsPanel from "@/components/admin/AdminReservationsPanel";
import AdminContactChat from "@/components/admin/AdminContactChat";
import { adminListContactThreads } from "@/app/actions/adminContactChat";
import {
  approveShow as approveShowAction,
  rejectShow as rejectShowAction,
  reassignShowOrganizer,
} from "@/app/actions/shows";
import { AdminShowCreateModal, AdminShowEditModal, OrganizerReassignModal } from "@/components/admin/AdminShowModals";
import { formatShowDate, formatShowPeriod } from "@/lib/showDate";
import type { Show, Profile, Contact, Review, Reservation } from "@/types";

type Tab = "stats" | "media-kit" | "shows" | "applications" | "members" | "contacts" | "reviews" | "reservations";

const TAB_VALUES: readonly Tab[] = [
  "stats", "media-kit", "shows", "applications", "members", "contacts", "reviews", "reservations",
] as const;

/**
 * 주소의 ?tab= 값을 읽어 초기 탭을 정한다. 2026-08-03 신설.
 *
 * 배경: 관리자 아침 요약 메일이 "승인 대기 공연 2건" 같은 줄마다 /admin?tab=shows 링크를 건다.
 * 그런데 탭이 순수 로컬 state라 쿼리를 무시해서, 링크를 눌러도 늘 기본 탭(shows)만 열렸다.
 * 알림에서 한 번에 그 자리로 가지 못하면 알림의 가치가 절반으로 준다.
 *
 * 값이 없거나 목록에 없는 문자열이면 기존 기본값을 그대로 쓴다(잘못된 링크로 화면이 비지 않게).
 */
function initialTabFromSearch(): Tab {
  if (typeof window === "undefined") return "shows";
  const raw = new URLSearchParams(window.location.search).get("tab");
  return TAB_VALUES.includes(raw as Tab) ? (raw as Tab) : "shows";
}

type AdminReviewRow = Review & {
  profiles?: { name: string | null } | null;
  shows?: { id: string; title: string } | null;
};

const CATEGORY_COLOR: Record<string, { bg: string; color: string }> = {
  "공연자 신청":     { bg: "#D4E4ED", color: "#2A5E7A" },
  "공연 등록 문의":  { bg: "#E6E1D6", color: "#0B5563" },
  "제작대행 문의":   { bg: "#EDD4E4", color: "#5C2A42" },
  "예매 / 환불":     { bg: "#EDE0D4", color: "#7A4A2A" },
  "협업 제안":       { bg: "#EDD4E4", color: "#7A2A5E" },
  // 2026-09-30 이전 이름 — 이미 접수된 문의가 이 이름으로 DB에 남아 있을 수 있어 색을 유지한다
  "협업 / 후원 제안": { bg: "#EDD4E4", color: "#7A2A5E" },
  "광고 / 제휴":     { bg: "#D4EDE8", color: "#2A7A6A" },
  "미디어 / 인터뷰": { bg: "#E0D4ED", color: "#4A2A7A" },
  "사이트 오류 신고": { bg: "#EDD4D4", color: "#A63D2F" },
  "개인정보 / 계정": { bg: "#D4EDD4", color: "#3A5E42" },
  "기타":            { bg: "#E0E0E0", color: "#5A5A5A" },
};

const StatusBadge = ({ status }: { status: string }) => {
  const map: Record<string, { label: string; bg: string; color: string }> = {
    pending:  { label: "대기중",  bg: "#E6E1D6", color: "#0B5563" },
    approved: { label: "승인됨",  bg: "#D4EDD4", color: "#3A5E42" },
    rejected: { label: "반려됨",  bg: "#EDD4D4", color: "#A63D2F" },
    resolved: { label: "처리완료", bg: "#D4EDD4", color: "#3A5E42" },
    member:   { label: "일반",    bg: "#E6E1D6", color: "#5A4A3E" },
    performer:{ label: "공연자",  bg: "#D4E4ED", color: "#2A5E7A" },
    admin:    { label: "관리자",  bg: "#EDD4E4", color: "#7A2A5E" },
  };
  const s = map[status] ?? { label: status, bg: "#E6E1D6", color: "#5A4A3E" };
  return (
    <span className="px-2 py-0.5 text-xs" style={{ backgroundColor: s.bg, color: s.color, fontFamily: "var(--font-inter)" }}>
      {s.label}
    </span>
  );
};

export default function AdminPage() {
  const router = useRouter();
  const [authState, setAuthState] = useState<"loading" | "unauthorized" | "ready">("loading");
  // 초기값을 함수로 넘겨 최초 렌더 때만 주소를 읽는다(매 렌더 파싱 방지).
  // 서버 렌더에서는 "shows"가 나오고 클라이언트에서 쿼리값으로 정정된다 — 이 페이지는
  // "use client" + 로그인 가드가 걸린 관리자 전용이라 하이드레이션 불일치가 화면에 드러나지 않는다.
  const [tab, setTab] = useState<Tab>(initialTabFromSearch);

  const [shows, setShows] = useState<Show[]>([]);
  const [members, setMembers] = useState<Profile[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [chatUnread, setChatUnread] = useState(0);
  useEffect(() => {
    // 처음 열 때 한 번 — 다른 탭에 있어도 「문의 확인」 숫자에 안 읽은 채팅이 보이게
    adminListContactThreads()
      .then((r) => { if (r.ok) setChatUnread(r.threads.filter((t) => t.unread).length); })
      .catch(() => {});
  }, []);
  const [trashedContacts, setTrashedContacts] = useState<Contact[]>([]);
  const [likes, setLikes] = useState<{ show_id: string }[]>([]);
  const [pageViews, setPageViews] = useState<{ path: string; referrer: string | null; session_id: string | null; is_admin: boolean; created_at: string }[]>([]);
  const [contactFilter, setContactFilter] = useState<string>("전체");
  const [contactView, setContactView] = useState<"active" | "trash">("active");
  const [dataLoading, setDataLoading] = useState(true);
  const [reviewShow, setReviewShow] = useState<Show | null>(null);
  const [adminReviews, setAdminReviews] = useState<AdminReviewRow[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [reviewFilter, setReviewFilter] = useState<"hidden" | "public" | "all">("hidden");

  // ── 공연 탭 전용 상태 (2026-09-10 신설) ──
  /** 로그인한 관리자 본인 id — 대리 등록 시 기본 등록자로 쓴다. */
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  /** 승인·반려·대리 등록 결과 한 줄. 메일이 나갔는지까지 여기서 알려 준다. */
  const [showsNotice, setShowsNotice] = useState<string | null>(null);
  /** 처리 중인 공연 id — 같은 버튼 두 번 누르는 것을 막는다. */
  const [busyShowId, setBusyShowId] = useState<string | null>(null);
  const [createShowOpen, setCreateShowOpen] = useState(false);
  /** 공연자를 넘길 대상 공연. null이면 모달 닫힘. */
  const [reassignTarget, setReassignTarget] = useState<Show | null>(null);
  /** 정보를 고칠 공연. null이면 수정 모달 닫힘. (2026-09-28) */
  const [editTarget, setEditTarget] = useState<Show | null>(null);
  /** 공연 탭 필터·검색 — 공연이 쌓이면 승인 대기 건이 목록 아래로 묻힌다. (2026-09-28) */
  const [showStatusFilter, setShowStatusFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [showQuery, setShowQuery] = useState("");
  /** 회원 탭 검색·역할 필터 (2026-09-28) */
  const [memberQuery, setMemberQuery] = useState("");
  const [memberRoleFilter, setMemberRoleFilter] = useState<"all" | "member" | "performer" | "admin">("all");
  /** 회원·문의 탭 처리 결과 한 줄 — alert 대신 화면에 남겨 둔다. */
  const [membersNotice, setMembersNotice] = useState<string | null>(null);

  const fetchAll = useCallback(async () => {
    const supabase = createClient();
    setDataLoading(true);

    // 방문자 로그 — 최근 90일치만 (집계 충분 + 쿼리 비용 방어)
    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    // Promise.allSettled로 격리 — page_views 테이블 미생성·RLS 오류가 통계 탭 전체를 죽이지 않도록
    const results = await Promise.allSettled([
      supabase.from("shows").select("*").order("created_at", { ascending: false }),
      supabase.from("profiles").select("*").order("created_at", { ascending: false }),
      supabase.from("contacts").select("*").order("created_at", { ascending: false }),
      supabase.from("likes").select("show_id"),
      supabase
        .from("reviews")
        .select("id, show_id, user_id, body, status, moderation, report_count, created_at, profiles(name), shows(id, title)")
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("page_views")
        .select("path, referrer, session_id, is_admin, created_at")
        .gte("created_at", ninetyDaysAgo.toISOString())
        .order("created_at", { ascending: false })
        .limit(50000),
      supabase
        .from("syus_reservations")
        .select("*, shows(title, schedule_start, schedule_end)")
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    // 각 쿼리 결과 안전 추출 — rejected 또는 PostgrestError 시 빈 배열로 fallback
    const safe = <T,>(idx: number): T[] => {
      const r = results[idx];
      if (r.status !== "fulfilled") return [];
      const data = (r.value as { data: unknown }).data;
      return Array.isArray(data) ? (data as T[]) : [];
    };

    const allContacts = safe<Contact>(2);
    setShows(safe<Show>(0));
    setMembers(safe<Profile>(1));
    setContacts(allContacts.filter((c) => !c.deleted_at));
    setTrashedContacts(allContacts.filter((c) => !!c.deleted_at));
    setLikes(safe<{ show_id: string }>(3));
    setAdminReviews(safe<AdminReviewRow>(4));
    setPageViews(safe<{ path: string; referrer: string | null; session_id: string | null; is_admin: boolean; created_at: string }>(5));
    setReservations(
      safe<Reservation & { shows?: { title?: string; schedule_start?: string; schedule_end?: string } | null }>(6).map((r) => ({
        ...r,
        show_title: r.shows?.title,
        schedule_start: r.shows?.schedule_start,
        schedule_end: r.shows?.schedule_end,
      }))
    );
    setDataLoading(false);
  }, []);

  /**
   * 예약 목록만 다시 읽는다 — 2026-09-28.
   * fetchAll은 탭 전체를 로딩 화면으로 바꿔 예약 패널을 내렸다 올리므로(처리 결과 한 줄이
   * 사라진다), 예약 패널의 새로고침은 이 가벼운 경로를 쓴다. 탭 옆 숫자도 여기서 맞춰진다.
   */
  const refreshReservations = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from("syus_reservations")
      .select("*, shows(title, schedule_start, schedule_end)")
      .order("created_at", { ascending: false })
      .limit(500);
    if (!Array.isArray(data)) return;
    setReservations(
      (data as (Reservation & { shows?: { title?: string; schedule_start?: string; schedule_end?: string } | null })[]).map((r) => ({
        ...r,
        show_title: r.shows?.title,
        schedule_start: r.shows?.schedule_start,
        schedule_end: r.shows?.schedule_end,
      }))
    );
  }, []);

  // 모달 ESC 닫기 + body 스크롤 잠금
  useEffect(() => {
    if (!reviewShow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReviewShow(null);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [reviewShow]);

  useEffect(() => {
    const supabase = createClient();
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) { router.push("/auth/login"); return; }

      const { data: profile } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", data.user.id)
        .single();

      if (profile?.role !== "admin") {
        setAuthState("unauthorized");
        return;
      }

      setAuthState("ready");
      setCurrentUserId(data.user.id);
      fetchAll();
    });
  }, [router, fetchAll]);

  /**
   * 공연 승인 — 2026-09-10부터 server action으로 위임.
   *
   * 그전에는 여기서 `shows.update({ status })` 한 줄만 실행했다. 상태는 바뀌지만
   * 공연팀에게는 아무 통보가 없어서, 자기 무대가 걸렸는지 알려면 다시 로그인해
   * 확인해야 했다 — 언제부터 홍보해도 되는지 아무도 알려 주지 않은 셈이다.
   * 이제 서버에서 상태 변경 + 공연 주소가 담긴 안내 메일이 한 흐름으로 처리된다.
   */
  const approveShow = async (id: string) => {
    setBusyShowId(id);
    const result = await approveShowAction(id);
    setBusyShowId(null);
    if (!result.ok) {
      alert(result.message);
      return;
    }
    setShows((prev) => prev.map((s) => s.id === id ? { ...s, status: "approved" } : s));
    // 상세 모달에서 눌렀다면 닫는다 — 메일이 나갔는지 알려 주는 안내줄이 모달 뒤에 가려지기 때문.
    setReviewShow(null);
    setShowsNotice(result.message);
  };

  /**
   * 공연 반려 — 사유를 한 줄 받아 server action으로 넘긴다.
   *
   * 취소를 누르면 아무 일도 일어나지 않는다(실수로 반려되는 것을 막는다).
   * 사유를 비운 채로 진행하면 상태만 바뀌고 메일은 나가지 않는다 — 무엇을 고쳐야
   * 하는지 모르는 반려 통보는 받는 쪽에 도움이 되지 않기 때문이다. 그래서 그 경우엔
   * 한 번 더 확인을 받는다.
   */
  const rejectShow = async (id: string, title: string) => {
    const input = window.prompt(
      `「${title}」을 반려합니다.\n\n어떤 점을 다시 살펴봐야 하는지 한 줄로 적어 주세요.\n이 문장이 그대로 공연팀에게 메일로 전해집니다.`,
      ""
    );
    if (input === null) return; // 취소
    const reason = input.trim();
    if (!reason) {
      const proceed = window.confirm(
        "사유가 비어 있습니다.\n이대로 진행하면 상태만 반려로 바뀌고 안내 메일은 나가지 않습니다.\n그래도 진행할까요?"
      );
      if (!proceed) return;
    }

    setBusyShowId(id);
    const result = await rejectShowAction(id, reason);
    setBusyShowId(null);
    if (!result.ok) {
      alert(result.message);
      return;
    }
    setShows((prev) => prev.map((s) => s.id === id ? { ...s, status: "rejected" } : s));
    setReviewShow(null);
    setShowsNotice(result.message);
  };

  /** 공연자 재지정 — 대리 등록한 공연을 나중에 그 학과 계정으로 넘긴다. */
  const handleReassign = async (showId: string, newOrganizerId: string) => {
    const result = await reassignShowOrganizer(showId, newOrganizerId);
    if (result.ok) {
      setShows((prev) => prev.map((s) => s.id === showId ? { ...s, organizer_id: newOrganizerId } : s));
      setReassignTarget(null);
      setShowsNotice(result.message);
    }
    return result;
  };

  /** 운영자 픽 토글 — 메인 페이지 노출 여부 */
  const toggleFeatured = async (id: string, featured: boolean) => {
    const supabase = createClient();
    const { error } = await supabase.from("shows").update({ featured }).eq("id", id);
    if (error) {
      console.error("[admin/toggleFeatured]", error);
      alert(`운영자 픽 변경 중 오류가 발생했습니다.\n${error.message}`);
      return;
    }
    setShows((prev) => prev.map((s) => s.id === id ? { ...s, featured } : s));
    setReviewShow((prev) => (prev && prev.id === id ? { ...prev, featured } : prev));
  };

  /** 관리자 강제 탈퇴 — Storage 포스터 + auth.users + CASCADE 데이터 삭제 */
  const forceDeleteMember = async (member: Profile) => {
    if (member.id === currentUserId) {
      alert("운영자 본인 계정은 여기서 탈퇴시킬 수 없습니다.");
      return;
    }
    // 무엇이 함께 사라지는지 숫자로 보여 준다 — "모든 공연"이라는 말만으로는 무게가 전해지지 않는다.
    const ownedShows = shows.filter((s) => s.organizer_id === member.id);
    const showLine = ownedShows.length
      ? `이 회원이 등록한 공연 ${ownedShows.length}건(${ownedShows.slice(0, 3).map((s) => `「${s.title}」`).join(", ")}${ownedShows.length > 3 ? " 외" : ""})도 함께 삭제됩니다.\n다른 계정으로 옮겨 두려면 먼저 공연 탭의 '공연자 변경'을 쓰세요.\n\n`
      : "";
    const confirmed = window.confirm(
      `정말로 "${member.name ?? member.email ?? member.id}" 회원을 강제 탈퇴시키겠습니까?\n\n` +
      showLine +
      `이 작업은 되돌릴 수 없으며, 해당 회원이 등록한 모든 공연·좋아요·문의 등이 영구 삭제됩니다.`
    );
    if (!confirmed) return;

    const res = await fetch("/api/admin/delete-user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetUserId: member.id }),
    });

    if (!res.ok) {
      const { error } = await res.json().catch(() => ({ error: "오류가 발생했습니다." }));
      alert(error ?? "탈퇴 처리 중 오류가 발생했습니다.");
      return;
    }

    // 회원·공연·문의 목록에서 즉시 반영 (탈퇴된 회원의 데이터 모두 cascade 삭제됨)
    setMembers((prev) => prev.filter((m) => m.id !== member.id));
    setShows((prev) => prev.filter((s) => s.organizer_id !== member.id));
    alert("회원 탈퇴가 완료되었습니다.");
  };

  /** 처리완료된 문의를 휴지통으로 이동 (소프트 삭제) */
  const trashContact = async (contact: Contact) => {
    if (contact.status !== "resolved") {
      alert("처리완료된 문의만 삭제할 수 있습니다.");
      return;
    }
    const confirmed = window.confirm(
      `"${contact.name}"님의 문의를 휴지통으로 이동하시겠습니까?\n\n휴지통에서 복구하거나 영구 삭제할 수 있습니다.`
    );
    if (!confirmed) return;

    const supabase = createClient();
    const now = new Date().toISOString();
    const { error, data } = await supabase
      .from("contacts")
      .update({ deleted_at: now })
      .eq("id", contact.id)
      .select();
    if (error || !data || data.length === 0) {
      alert("삭제 중 오류가 발생했습니다. (deleted_at 컬럼·RLS 정책 확인 필요)");
      return;
    }
    setContacts((prev) => prev.filter((c) => c.id !== contact.id));
    setTrashedContacts((prev) => [{ ...contact, deleted_at: now }, ...prev]);
  };

  /** 휴지통에 있는 문의를 복구 */
  const restoreContact = async (contact: Contact) => {
    const supabase = createClient();
    const { error, data } = await supabase
      .from("contacts")
      .update({ deleted_at: null })
      .eq("id", contact.id)
      .select();
    if (error || !data || data.length === 0) {
      alert("복구 중 오류가 발생했습니다.");
      return;
    }
    setTrashedContacts((prev) => prev.filter((c) => c.id !== contact.id));
    setContacts((prev) => [{ ...contact, deleted_at: null }, ...prev]);
  };

  /** 휴지통에 있는 문의를 영구 삭제 */
  const permanentlyDeleteContact = async (contact: Contact) => {
    const confirmed = window.confirm(
      `"${contact.name}"님의 문의를 영구 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.`
    );
    if (!confirmed) return;

    const supabase = createClient();
    const { error, data } = await supabase
      .from("contacts")
      .delete()
      .eq("id", contact.id)
      .select();
    if (error || !data || data.length === 0) {
      alert("영구 삭제 중 오류가 발생했습니다. RLS DELETE 정책이 필요합니다.");
      return;
    }
    setTrashedContacts((prev) => prev.filter((c) => c.id !== contact.id));
  };

  /** 휴지통 전체 비우기 */
  const emptyContactTrash = async () => {
    if (trashedContacts.length === 0) return;
    const confirmed = window.confirm(
      `휴지통의 ${trashedContacts.length}건을 모두 영구 삭제하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.`
    );
    if (!confirmed) return;

    const supabase = createClient();
    const { error, data } = await supabase
      .from("contacts")
      .delete()
      .not("deleted_at", "is", null)
      .select();
    if (error) {
      alert("휴지통 비우기 중 오류가 발생했습니다.");
      return;
    }
    if (!data || data.length === 0) {
      alert("삭제된 항목이 없습니다. RLS DELETE 정책이 필요합니다.");
      return;
    }
    setTrashedContacts([]);
  };

  const updateMemberRole = async (id: string, role: "member" | "performer" | "admin") => {
    // 2026-09-28: 선택 상자를 바꾸는 즉시 저장되던 것을 한 번 확인받도록 바꿨다.
    // 스크롤하다 잘못 건드리면 그 자리에서 누군가 '관리자'가 되고, 되돌릴 때까지
    // 회원 개인정보·공연 삭제 권한이 열려 있었다. 선택 상자는 제어 컴포넌트라
    // 취소하면 원래 값으로 그대로 돌아간다.
    const target = members.find((m) => m.id === id);
    const who = target?.name || target?.email || "이 회원";
    const roleLabel = { member: "일반", performer: "공연자", admin: "관리자" }[role];
    const warning =
      role === "admin"
        ? "\n\n관리자는 모든 회원 정보·공연·문의를 보고 지울 수 있습니다. 운영진이 맞는지 다시 확인해 주세요."
        : id === currentUserId
          ? "\n\n본인 계정입니다. 관리자 권한을 내려놓으면 이 화면에 다시 들어올 수 없습니다."
          : "";
    if (!window.confirm(`${who}님의 역할을 '${roleLabel}'(으)로 바꿀까요?${warning}`)) return;

    // profiles RLS 강화로 브라우저(anon)에서는 타인 row update 불가
    // → server API + service role로 처리 (admin 검증 후 RLS 우회)
    try {
      const res = await fetch("/api/admin/update-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: id, newRole: role }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({} as { error?: string }));
        console.error("[admin/updateMemberRole]", { status: res.status, data });
        alert(`회원 역할 변경 중 오류가 발생했습니다.\n${data.error ?? res.statusText}`);
        return;
      }
      setMembers((prev) => prev.map((m) => m.id === id ? { ...m, role } : m));
      setMembersNotice(`${who}님의 역할을 '${roleLabel}'(으)로 바꿨습니다.`);
    } catch (err) {
      console.error("[admin/updateMemberRole]", err);
      alert("회원 역할 변경 중 네트워크 오류가 발생했습니다.");
    }
  };

  const resolveContact = async (id: string) => {
    const supabase = createClient();
    const { error } = await supabase.from("contacts").update({ status: "resolved" }).eq("id", id);
    if (error) {
      console.error("[admin/resolveContact]", error);
      alert(`문의 처리 중 오류가 발생했습니다.\n${error.message}`);
      return;
    }
    setContacts((prev) => prev.map((c) => c.id === id ? { ...c, status: "resolved" } : c));
  };

  /**
   * 처리완료를 되돌린다 — 2026-09-28 신설.
   * 처리완료는 한 번 누르면 되돌릴 길이 없어서, 잘못 누른 문의는 '미처리' 숫자에서
   * 빠진 채 잊혔다. 답장을 기다리는 문의가 조용히 사라지지 않게 대기로 되돌릴 수 있게 한다.
   */
  const reopenContact = async (id: string) => {
    const supabase = createClient();
    const { error } = await supabase.from("contacts").update({ status: "pending" }).eq("id", id);
    if (error) {
      console.error("[admin/reopenContact]", error);
      alert(`되돌리는 중 오류가 발생했습니다.\n${error.message}`);
      return;
    }
    setContacts((prev) => prev.map((c) => c.id === id ? { ...c, status: "pending" } : c));
  };

  /** 공연 영구 삭제 — Storage 포스터 + DB row 제거 */
  const deleteShow = async (show: Show) => {
    const confirmed = window.confirm(
      `"${show.title}" 공연을 영구 삭제하시겠습니까?\n\n포스터 이미지와 공연 정보가 완전히 제거되며 복구할 수 없습니다.`
    );
    if (!confirmed) return;

    const supabase = createClient();

    // 1. Storage에서 포스터 삭제
    if (show.poster_url) {
      const filename = show.poster_url.split("/posters/").pop();
      if (filename) {
        await supabase.storage.from("posters").remove([filename]);
      }
    }

    // 2. DB에서 공연 row 삭제
    const { error } = await supabase.from("shows").delete().eq("id", show.id);
    if (!error) {
      setShows((prev) => prev.filter((s) => s.id !== show.id));
      setReviewShow((prev) => (prev && prev.id === show.id ? null : prev));
    } else {
      alert("삭제 중 오류가 발생했습니다.");
    }
  };

  /**
   * 공연자 신청 승인 — server action으로 위임.
   * DB 갱신 + 승인 메일 발송이 서버에서 한 흐름으로 처리된다.
   * 화면은 ok 응답을 받으면 낙관적으로 갱신한다.
   */
  const approvePerformerApplication = async (id: string) => {
    const result = await approvePerformerAction(id);
    if (result.ok) {
      setMembers((prev) => prev.map((m) =>
        m.id === id ? { ...m, role: "performer", performer_status: "approved" } : m
      ));
    } else {
      alert(result.message);
    }
  };

  /** 공연자 신청 반려 — server action으로 위임 (메일 발송 없음, 상태만 변경) */
  const rejectPerformerApplication = async (id: string) => {
    const result = await rejectPerformerAction(id);
    if (result.ok) {
      setMembers((prev) => prev.map((m) =>
        m.id === id ? { ...m, performer_status: "rejected" } : m
      ));
    } else {
      alert(result.message);
    }
  };

  // ── 상태별 화면 ──────────────────────────────
  if (authState === "loading") {
    return (
      <div className="pt-24 md:pt-36 min-h-screen" style={{ backgroundColor: "#F0EEE9" }}>
        <PageLoader />
      </div>
    );
  }

  if (authState === "unauthorized") {
    return (
      <div className="pt-24 md:pt-36 min-h-screen flex items-center justify-center px-6" style={{ backgroundColor: "#F0EEE9" }}>
        <div className="text-center space-y-4">
          <p className="text-xs tracking-[0.3em] uppercase" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
            403
          </p>
          <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#0B5563" }}>
            접근 권한이 없습니다
          </h1>
          <p className="text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
            관리자 계정으로 로그인해주세요.
          </p>
        </div>
      </div>
    );
  }

  // ── 통계 ──────────────────────────────────────
  const pendingShows = shows.filter((s) => s.status === "pending").length;
  const pendingContacts = contacts.filter((c) => c.status === "pending").length;
  // 2026-12-14 채팅 문의 — 안 읽은 대화 수(채팅함이 목록을 받을 때마다 알려 준다)
  const pendingApplications = members.filter((m) => m.performer_status === "pending").length;

  // 공연 탭 — 상태 필터 + 검색(공연명·공연자·학과·공연장)
  const showNeedle = showQuery.trim().toLowerCase();
  const filteredShows = shows.filter((s) => {
    if (showStatusFilter !== "all" && s.status !== showStatusFilter) return false;
    if (!showNeedle) return true;
    // 등록 계정의 이름·이메일도 함께 찾는다 — 회원 탭의 '등록 공연 N건'에서 넘어올 때 쓰인다.
    const owner = members.find((m) => m.id === s.organizer_id);
    return [s.title, s.performer_name, s.school_department, s.venue, owner?.name, owner?.email]
      .some((v) => (v ?? "").toLowerCase().includes(showNeedle));
  });

  // 회원 탭 — 역할 필터 + 검색(이름·이메일)
  const memberNeedle = memberQuery.trim().toLowerCase();
  const filteredMembers = members.filter((m) => {
    if (memberRoleFilter !== "all" && m.role !== memberRoleFilter) return false;
    if (!memberNeedle) return true;
    return `${m.name ?? ""} ${m.email ?? ""}`.toLowerCase().includes(memberNeedle);
  });
  /** 회원별 등록 공연 수 — 강제 탈퇴 전에 무엇이 함께 지워지는지 보여 주기 위해 */
  const showCountByOrganizer = shows.reduce<Record<string, number>>((acc, s) => {
    if (s.organizer_id) acc[s.organizer_id] = (acc[s.organizer_id] ?? 0) + 1;
    return acc;
  }, {});

  /** organizer_id → 화면에 보여 줄 이름. 회원 목록에 없으면 id 앞자리만 보여 준다. */
  const memberLabel = (id?: string | null): string => {
    if (!id) return "없음";
    const m = members.find((x) => x.id === id);
    const base = m?.name || m?.email || `${id.slice(0, 8)}…`;
    return id === currentUserId ? `${base} (운영자 본인)` : base;
  };

  return (
    <div className="pt-24 md:pt-36 min-h-screen px-6 md:px-12 lg:px-20 py-20" style={{ backgroundColor: "#F0EEE9" }}>
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="mb-10">
          <p className="text-xs tracking-[0.3em] uppercase mb-2" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
            Admin
          </p>
          <h1 className="text-3xl font-bold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#0B5563" }}>
            관리자 페이지
          </h1>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
          {[
            { label: "공연 승인 대기",  value: pendingShows,        highlight: pendingShows > 0 },
            { label: "공연자 신청",     value: pendingApplications, highlight: pendingApplications > 0 },
            { label: "미처리 문의",     value: pendingContacts,     highlight: pendingContacts > 0 },
            { label: "전체 공연",       value: shows.length,         highlight: false },
          ].map((s) => (
            <div
              key={s.label}
              className="p-6 text-center"
              style={{
                backgroundColor: s.highlight ? "#0B5563" : "#E6E1D6",
                color: s.highlight ? "#F0EEE9" : "#4A3B33",
              }}
            >
              <p className="text-3xl font-bold mb-1" style={{ fontFamily: "var(--font-inter)" }}>
                {dataLoading ? "—" : s.value}
              </p>
              <p className="text-xs tracking-wide" style={{ fontFamily: "var(--font-noto-sans-kr)", opacity: s.highlight ? 0.9 : 0.6 }}>
                {s.label}
              </p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="flex gap-0 mb-8 overflow-x-auto" style={{ borderBottom: "1px solid #D4CFC1" }}>
          {([
            { key: "stats",        label: "통계" },
            { key: "media-kit",    label: "광고" },
            { key: "shows",        label: `공연 승인${pendingShows ? ` (${pendingShows})` : ""}` },
            { key: "applications", label: `공연자 신청${pendingApplications ? ` (${pendingApplications})` : ""}` },
            { key: "members",      label: "회원 관리" },
            { key: "contacts",     label: `문의 확인${pendingContacts + chatUnread ? ` (${pendingContacts + chatUnread})` : ""}` },
            { key: "reviews",      label: `후기 검토${adminReviews.filter((r) => r.status === "hidden").length ? ` (${adminReviews.filter((r) => r.status === "hidden").length})` : ""}` },
            { key: "reservations", label: `예약 관리${reservations.filter((r) => r.status !== "cancelled").length ? ` (${reservations.filter((r) => r.status !== "cancelled").length})` : ""}` },
          ] as const).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className="px-6 py-3 text-sm tracking-wide transition-colors"
              style={{
                fontFamily: "var(--font-noto-sans-kr)",
                color: tab === t.key ? "#0B5563" : "#5A4A3E",
                borderBottom: tab === t.key ? "2px solid #0B5563" : "2px solid transparent",
                marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {dataLoading ? (
          <PageLoader />
        ) : (
          <>
            {/* ── 통계 탭 ── */}
            {tab === "stats" && (
              <AdminStats shows={shows} members={members} likes={likes} pageViews={pageViews} />
            )}

            {/* ── 광고 탭 (미디어킷) ── */}
            {tab === "media-kit" && (
              <AdMediaKit shows={shows} members={members} />
            )}

            {/* ── 공연 승인 탭 ── */}
            {tab === "shows" && (
              <div>
                {/* 처리 결과 한 줄 — 메일이 나갔는지까지 여기서 알려 준다 */}
                {showsNotice && (
                  <div
                    className="mb-6 px-4 py-3 text-xs flex items-start justify-between gap-3"
                    style={{
                      fontFamily: "var(--font-noto-sans-kr)",
                      backgroundColor: "#E6E1D6",
                      color: "#3A2E27",
                      border: "1px solid #D4CFC1",
                      lineHeight: 1.7,
                    }}
                  >
                    <span>{showsNotice}</span>
                    <button
                      type="button"
                      onClick={() => setShowsNotice(null)}
                      aria-label="알림 닫기"
                      className="shrink-0"
                      style={{ color: "#5A4A3E" }}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* 대리 등록 — 대면·메일로 이미 받은 공연을 그 자리에서 올린다 */}
                <div className="mb-6 flex items-start justify-between gap-4 flex-wrap">
                  <p className="text-xs max-w-xl" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", lineHeight: 1.8 }}>
                    미팅이나 메일로 포스터·일정을 이미 받으셨다면, 상대를 가입 절차로 돌려보내지 않고
                    여기서 대신 올릴 수 있습니다. 나중에 그 학과가 가입하면 각 행의 &lsquo;공연자 변경&rsquo;으로 넘겨주시면 됩니다.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreateShowOpen(true)}
                    className="text-xs px-5 py-2.5 tracking-wide transition-opacity shrink-0"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#5C2A42", color: "#F0EEE9" }}
                    onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.85"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
                    onFocus={(e) => { e.currentTarget.style.boxShadow = "0 0 0 2px #F0EEE9, 0 0 0 4px #5C2A42"; }}
                    onBlur={(e) => { e.currentTarget.style.boxShadow = "none"; }}
                    onMouseDown={(e) => { e.currentTarget.style.opacity = "0.7"; }}
                    onMouseUp={(e) => { e.currentTarget.style.opacity = "0.85"; }}
                  >
                    + 공연 대리 등록
                  </button>
                </div>

                {/* 상태 필터 + 검색 */}
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  {([
                    { key: "all", label: "전체", count: shows.length },
                    { key: "pending", label: "승인 대기", count: shows.filter((s) => s.status === "pending").length },
                    { key: "approved", label: "게시 중", count: shows.filter((s) => s.status === "approved").length },
                    { key: "rejected", label: "반려", count: shows.filter((s) => s.status === "rejected").length },
                  ] as const).map((f) => {
                    const active = showStatusFilter === f.key;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setShowStatusFilter(f.key)}
                        aria-pressed={active}
                        className="px-3 py-1.5 text-xs tracking-wide transition-colors"
                        style={{
                          fontFamily: "var(--font-noto-sans-kr)",
                          backgroundColor: active ? "#0B5563" : "transparent",
                          color: active ? "#F0EEE9" : "#0B5563",
                          border: `1px solid ${active ? "#0B5563" : "#D4CFC1"}`,
                        }}
                      >
                        {f.label} <span style={{ opacity: 0.7 }}>({f.count})</span>
                      </button>
                    );
                  })}
                  <input
                    type="search"
                    value={showQuery}
                    onChange={(e) => setShowQuery(e.target.value)}
                    placeholder="공연명·공연자·학과·공연장·등록 계정"
                    aria-label="공연 검색"
                    className="px-3 py-1.5 text-xs flex-1 min-w-[180px] outline-none"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#FFFFFF", color: "#3A2E27", border: "1px solid #D4CFC1" }}
                  />
                </div>

                <div className="overflow-x-auto">
                {filteredShows.length === 0 ? (
                  <p className="text-center py-20 text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                    {shows.length === 0 ? "등록된 공연이 없습니다." : "조건에 맞는 공연이 없습니다. 필터나 검색어를 바꿔 보세요."}
                  </p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr style={{ borderBottom: "1px solid #D4CFC1" }}>
                        {["공연명", "공연자", "장소", "일정", "상태", "관리"].map((h) => (
                          <th key={h} className="text-left py-3 px-3 text-xs tracking-wider" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredShows.map((show) => (
                        <tr key={show.id} style={{ borderBottom: "1px solid #E6E1D6" }}>
                          <td className="py-4 px-3 font-medium" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#4A3B33" }}>
                            <button
                              type="button"
                              onClick={() => setReviewShow(show)}
                              className="text-left hover:underline transition-colors"
                              style={{ color: "#0B5563", cursor: "pointer" }}
                              title="클릭하여 상세 검토"
                            >
                              {show.title}
                            </button>
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                            {show.performer_name ?? "—"}
                            {/* 어느 계정에 매여 있는 공연인지 — 대리 등록분을 넘길 때 필요한 정보 */}
                            <span className="block mt-1" style={{ color: "#8A8278" }}>
                              계정: {memberLabel(show.organizer_id)}
                            </span>
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                            {show.venue}
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {/* 날짜 표시는 사이트 공통 포맷 (2026-08-03). 목록이라 요일은 뺀다. */}
                            {formatShowPeriod(show.schedule_start, show.schedule_end, { weekday: false }) || "—"}
                          </td>
                          <td className="py-4 px-3">
                            <StatusBadge status={show.status} />
                          </td>
                          <td className="py-4 px-3">
                            <div className="flex gap-2 flex-wrap">
                              {show.status !== "approved" && (
                                <button
                                  onClick={() => approveShow(show.id)}
                                  disabled={busyShowId === show.id}
                                  className="text-xs px-3 py-1 transition-colors disabled:opacity-50"
                                  style={{ color: "#3A5E42", border: "1px solid #3A5E42" }}
                                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#D4EDD4"; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                >
                                  {busyShowId === show.id ? "처리 중" : "승인"}
                                </button>
                              )}
                              {show.status !== "rejected" && (
                                <button
                                  onClick={() => rejectShow(show.id, show.title)}
                                  disabled={busyShowId === show.id}
                                  className="text-xs px-3 py-1 transition-colors disabled:opacity-50"
                                  style={{ color: "#A63D2F", border: "1px solid #A63D2F" }}
                                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#EDD4D4"; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                >
                                  반려
                                </button>
                              )}
                              {/* 정보 수정 — 공연자 계정이 없는 공연도 운영자가 바로 고칠 수 있게 (2026-09-28) */}
                              <button
                                onClick={() => setEditTarget(show)}
                                className="text-xs px-3 py-1 transition-colors"
                                style={{ color: "#0B5563", border: "1px solid #0B5563" }}
                                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#E6E1D6"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                              >
                                수정
                              </button>
                              {show.status === "approved" && (
                                <a
                                  href={`/muol/shows/${show.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs px-3 py-1 transition-colors"
                                  style={{ color: "#5A4A3E", border: "1px solid #D4CFC1" }}
                                >
                                  공연 보기 ↗
                                </a>
                              )}
                              {/* 공연자 변경 — 대리 등록분을 나중에 그 학과 계정으로 넘기는 자리 */}
                              <button
                                onClick={() => setReassignTarget(show)}
                                className="text-xs px-3 py-1 transition-colors"
                                style={{ color: "#0B5563", border: "1px solid #0B5563" }}
                                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#E6E1D6"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                              >
                                공연자 변경
                              </button>
                              <button
                                onClick={() => deleteShow(show)}
                                className="text-xs px-3 py-1 transition-colors"
                                style={{ color: "#F0EEE9", backgroundColor: "#4A3B33", border: "1px solid #4A3B33" }}
                                onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.8"; }}
                                onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
                              >
                                삭제
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                </div>
              </div>
            )}

            {/* ── 공연자 신청 탭 ── */}
            {tab === "applications" && (
              <div className="overflow-x-auto">
                {(() => {
                  const pendingList = members.filter((m) => m.performer_status === "pending");
                  if (pendingList.length === 0) {
                    return (
                      <p className="text-center py-20 text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                        대기 중인 공연자 신청이 없습니다.
                      </p>
                    );
                  }
                  return (
                    <table className="w-full text-sm">
                      <thead>
                        <tr style={{ borderBottom: "1px solid #D4CFC1" }}>
                          {["이름", "이메일", "가입일", "관리"].map((h) => (
                            <th key={h} className="text-left py-3 px-3 text-xs tracking-wider" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pendingList.map((m) => (
                          <tr key={m.id} style={{ borderBottom: "1px solid #E6E1D6" }}>
                            <td className="py-4 px-3 font-medium" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#4A3B33" }}>
                              {m.name ?? "—"}
                            </td>
                            <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                              {m.email ?? <span style={{ fontStyle: "italic" }}>이메일 없음</span>}
                            </td>
                            <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                              {m.created_at.slice(0, 10)}
                            </td>
                            <td className="py-4 px-3">
                              <div className="flex gap-3">
                                <button
                                  onClick={() => approvePerformerApplication(m.id)}
                                  className="text-xs px-3 py-1 transition-colors"
                                  style={{ color: "#3A5E42", border: "1px solid #3A5E42" }}
                                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#D4EDD4"; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                >
                                  승인
                                </button>
                                <button
                                  onClick={() => rejectPerformerApplication(m.id)}
                                  className="text-xs px-3 py-1 transition-colors"
                                  style={{ color: "#A63D2F", border: "1px solid #A63D2F" }}
                                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#EDD4D4"; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                >
                                  반려
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            )}

            {/* ── 회원 관리 탭 ── */}
            {tab === "members" && (
              <div>
                {membersNotice && (
                  <div
                    className="mb-5 px-4 py-3 text-xs flex items-start justify-between gap-3"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#E6E1D6", color: "#3A2E27", border: "1px solid #D4CFC1", lineHeight: 1.7 }}
                  >
                    <span>{membersNotice}</span>
                    <button type="button" onClick={() => setMembersNotice(null)} aria-label="알림 닫기" className="shrink-0" style={{ color: "#5A4A3E" }}>
                      ✕
                    </button>
                  </div>
                )}

                {/* 역할 필터 + 검색 */}
                <div className="mb-5 flex flex-wrap items-center gap-2">
                  {([
                    { key: "all", label: "전체" },
                    { key: "member", label: "일반" },
                    { key: "performer", label: "공연자" },
                    { key: "admin", label: "관리자" },
                  ] as const).map((f) => {
                    const active = memberRoleFilter === f.key;
                    const count = f.key === "all" ? members.length : members.filter((m) => m.role === f.key).length;
                    return (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setMemberRoleFilter(f.key)}
                        aria-pressed={active}
                        className="px-3 py-1.5 text-xs tracking-wide transition-colors"
                        style={{
                          fontFamily: "var(--font-noto-sans-kr)",
                          backgroundColor: active ? "#0B5563" : "transparent",
                          color: active ? "#F0EEE9" : "#0B5563",
                          border: `1px solid ${active ? "#0B5563" : "#D4CFC1"}`,
                        }}
                      >
                        {f.label} <span style={{ opacity: 0.7 }}>({count})</span>
                      </button>
                    );
                  })}
                  <input
                    type="search"
                    value={memberQuery}
                    onChange={(e) => setMemberQuery(e.target.value)}
                    placeholder="이름·이메일"
                    aria-label="회원 검색"
                    className="px-3 py-1.5 text-xs flex-1 min-w-[160px] outline-none"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#FFFFFF", color: "#3A2E27", border: "1px solid #D4CFC1" }}
                  />
                </div>

              <div className="overflow-x-auto" data-clarity-mask="True">
                {filteredMembers.length === 0 ? (
                  <p className="text-center py-20 text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                    {members.length === 0 ? "가입된 회원이 없습니다." : "조건에 맞는 회원이 없습니다."}
                  </p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr style={{ borderBottom: "1px solid #D4CFC1" }}>
                        {["이름", "이메일", "역할", "가입일", "등록 공연", "역할 변경", "관리"].map((h) => (
                          <th key={h} className="text-left py-3 px-3 text-xs tracking-wider" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMembers.map((m) => (
                        <tr key={m.id} style={{ borderBottom: "1px solid #E6E1D6" }}>
                          <td className="py-4 px-3 font-medium" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                            {m.name ?? "—"}
                            {m.id === currentUserId && (
                              <span className="block text-xs font-normal" style={{ color: "#8A8278" }}>운영자 본인</span>
                            )}
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {m.email ? (
                              <a href={`mailto:${m.email}`} className="hover:underline" style={{ color: "#0B5563" }}>{m.email}</a>
                            ) : (
                              <span style={{ fontStyle: "italic" }}>이메일 없음</span>
                            )}
                          </td>
                          <td className="py-4 px-3">
                            <StatusBadge status={m.role} />
                            {m.performer_status === "pending" && (
                              <span className="block text-xs mt-1" style={{ color: "#0B5563" }}>공연자 신청 대기</span>
                            )}
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {m.created_at.slice(0, 10)}
                          </td>
                          <td className="py-4 px-3 text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                            {showCountByOrganizer[m.id] ? (
                              <button
                                type="button"
                                onClick={() => { setShowStatusFilter("all"); setShowQuery(m.email || m.name || ""); setTab("shows"); }}
                                className="underline"
                                style={{ color: "#0B5563" }}
                                title="공연 탭에서 이 회원 이름으로 찾아봅니다"
                              >
                                {showCountByOrganizer[m.id]}건
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-4 px-3">
                            <select
                              value={m.role}
                              onChange={(e) => updateMemberRole(m.id, e.target.value as "member" | "performer" | "admin")}
                              className="text-xs px-2 py-1 outline-none"
                              style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#E6E1D6", color: "#4A3B33", border: "1px solid #D4CFC1" }}
                            >
                              <option value="member">일반</option>
                              <option value="performer">공연자</option>
                              <option value="admin">관리자</option>
                            </select>
                          </td>
                          <td className="py-4 px-3">
                            <button
                              onClick={() => forceDeleteMember(m)}
                              className="text-xs px-3 py-1 transition-colors"
                              style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#F0EEE9", backgroundColor: "#4A3B33", border: "1px solid #4A3B33" }}
                              onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.8"; }}
                              onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
                            >
                              강제 탈퇴
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              </div>
            )}

            {/* ── 문의 확인 탭 ── */}
            {tab === "contacts" && (
              <div className="space-y-6">
                {/* 2026-12-14 채팅 문의 — 새 문의는 모두 여기로 온다. 아래는 지난 양식 문의(보존). */}
                <AdminContactChat onUnreadCount={setChatUnread} />
                <h2 className="text-lg font-semibold pt-6" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#2B211C", borderTop: "1px solid #D4CFC1" }}>
                  지난 양식 문의
                </h2>
                {/* 활성 / 휴지통 서브 토글 */}
                <div className="flex flex-wrap gap-2 pb-3" style={{ borderBottom: "1px solid #D4CFC1" }}>
                  {([
                    { key: "active", label: "활성 문의", count: contacts.length },
                    { key: "trash",  label: "휴지통",    count: trashedContacts.length },
                  ] as const).map(({ key, label, count }) => {
                    const isActive = contactView === key;
                    return (
                      <button
                        key={key}
                        onClick={() => setContactView(key)}
                        className="px-4 py-1.5 text-xs tracking-wide transition-colors"
                        style={{
                          fontFamily: "var(--font-noto-sans-kr)",
                          backgroundColor: isActive ? "#4A3B33" : "transparent",
                          color: isActive ? "#F0EEE9" : "#4A3B33",
                          border: `1px solid ${isActive ? "#4A3B33" : "#D4CFC1"}`,
                        }}
                      >
                        {label}{count > 0 && <span style={{ opacity: 0.7, marginLeft: 6 }}>({count})</span>}
                      </button>
                    );
                  })}
                </div>

                {contactView === "active" && (
                  <>
                {/* 카테고리 필터 */}
                <div className="flex flex-wrap gap-2">
                  {(() => {
                    const categoryCounts: Record<string, number> = { "전체": contacts.length };
                    for (const c of contacts) {
                      const key = c.category ?? "기타";
                      categoryCounts[key] = (categoryCounts[key] ?? 0) + 1;
                    }
                    // 지금 목록에 없는 유형(예: 이름이 바뀌기 전 「협업 / 후원 제안」)으로 들어온 문의도
                    // 필터에서 골라 볼 수 있게, 실제로 1건 이상 있는 옛 유형은 뒤에 붙인다.
                    const known = new Set<string>(["전체", ...CONTACT_CATEGORIES]);
                    const legacy = Object.keys(categoryCounts).filter((k) => !known.has(k));
                    const filterOptions = ["전체", ...CONTACT_CATEGORIES, ...legacy];
                    return filterOptions.map((opt) => {
                      const isActive = contactFilter === opt;
                      const count = categoryCounts[opt] ?? 0;
                      return (
                        <button
                          key={opt}
                          onClick={() => setContactFilter(opt)}
                          className="px-3 py-1.5 text-xs tracking-wide transition-colors"
                          style={{
                            fontFamily: "var(--font-noto-sans-kr)",
                            backgroundColor: isActive ? "#0B5563" : "transparent",
                            color: isActive ? "#F0EEE9" : "#0B5563",
                            border: `1px solid ${isActive ? "#0B5563" : "#D4CFC1"}`,
                          }}
                        >
                          {opt}{count > 0 && <span style={{ opacity: 0.7, marginLeft: 6 }}>({count})</span>}
                        </button>
                      );
                    });
                  })()}
                </div>

                {(() => {
                  const filteredContacts = contactFilter === "전체"
                    ? contacts
                    : contacts.filter((c) => (c.category ?? "기타") === contactFilter);

                  if (filteredContacts.length === 0) {
                    return (
                      <p className="text-center py-20 text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                        {contactFilter === "전체" ? "접수된 문의가 없습니다." : `"${contactFilter}" 유형의 문의가 없습니다.`}
                      </p>
                    );
                  }

                  return (
                    <div className="space-y-4">
                      {filteredContacts.map((c) => {
                        const cat = c.category ?? "기타";
                        const catColor = CATEGORY_COLOR[cat] ?? { bg: "#E0E0E0", color: "#5A5A5A" };
                        return (
                          <div key={c.id} className="p-6" style={{ backgroundColor: "#E6E1D6" }}>
                            <div className="flex items-start justify-between mb-3 gap-3 flex-wrap">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap mb-1.5">
                                  <span
                                    className="px-2 py-0.5 text-xs tracking-wide"
                                    style={{
                                      fontFamily: "var(--font-noto-sans-kr)",
                                      backgroundColor: catColor.bg,
                                      color: catColor.color,
                                    }}
                                  >
                                    {cat}
                                  </span>
                                  <p className="font-semibold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#4A3B33" }}>
                                    {c.name}
                                  </p>
                                </div>
                                <p className="text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                                  {c.email}
                                  {c.phone ? ` · ${c.phone}` : ""}
                                  {" · "}
                                  {c.created_at.slice(0, 10)}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                <StatusBadge status={c.status} />
                                {c.status === "pending" && (
                                  <button
                                    onClick={() => resolveContact(c.id)}
                                    className="text-xs px-3 py-1 transition-colors"
                                    style={{ color: "#3A5E42", border: "1px solid #3A5E42" }}
                                    onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#D4EDD4"; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                  >
                                    처리완료
                                  </button>
                                )}
                                {/* 답장 — 메일 앱이 받는 사람·제목을 채운 채로 열린다 */}
                                {c.email && (
                                  <a
                                    href={`mailto:${c.email}?subject=${encodeURIComponent(`[사유유사 SYUS] ${cat} 문의에 답장드립니다`)}`}
                                    className="text-xs px-3 py-1 transition-colors"
                                    style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563", border: "1px solid #0B5563" }}
                                  >
                                    메일로 답장
                                  </a>
                                )}
                                {c.status === "resolved" && (
                                  <button
                                    onClick={() => reopenContact(c.id)}
                                    className="text-xs px-3 py-1 transition-colors"
                                    style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", border: "1px solid #D4CFC1" }}
                                    onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#F0EEE9"; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                  >
                                    다시 대기로
                                  </button>
                                )}
                                {c.status === "resolved" && (
                                  <button
                                    onClick={() => trashContact(c)}
                                    className="text-xs px-3 py-1 transition-colors"
                                    style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#F0EEE9", backgroundColor: "#4A3B33", border: "1px solid #4A3B33" }}
                                    onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.8"; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
                                  >
                                    휴지통으로 이동
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                              {c.message}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
                  </>
                )}

                {contactView === "trash" && (
                  <>
                    {trashedContacts.length === 0 ? (
                      <p className="text-center py-20 text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                        휴지통이 비어 있습니다.
                      </p>
                    ) : (
                      <>
                        <div className="flex justify-end">
                          <button
                            onClick={emptyContactTrash}
                            className="text-xs px-4 py-1.5 transition-colors"
                            style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#A63D2F", border: "1px solid #A63D2F" }}
                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#EDD4D4"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                          >
                            휴지통 비우기 ({trashedContacts.length}건 영구 삭제)
                          </button>
                        </div>
                        <div className="space-y-4">
                          {trashedContacts.map((c) => {
                            const cat = c.category ?? "기타";
                            const catColor = CATEGORY_COLOR[cat] ?? { bg: "#E0E0E0", color: "#5A5A5A" };
                            return (
                              <div key={c.id} className="p-6" style={{ backgroundColor: "#E6E1D6", opacity: 0.75 }}>
                                <div className="flex items-start justify-between mb-3 gap-3 flex-wrap">
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap mb-1.5">
                                      <span
                                        className="px-2 py-0.5 text-xs tracking-wide"
                                        style={{
                                          fontFamily: "var(--font-noto-sans-kr)",
                                          backgroundColor: catColor.bg,
                                          color: catColor.color,
                                        }}
                                      >
                                        {cat}
                                      </span>
                                      <p className="font-semibold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#4A3B33" }}>
                                        {c.name}
                                      </p>
                                    </div>
                                    <p className="text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                                      {c.email}
                                      {c.phone ? ` · ${c.phone}` : ""}
                                      {" · 접수: "}
                                      {c.created_at.slice(0, 10)}
                                      {c.deleted_at && ` · 삭제: ${c.deleted_at.slice(0, 10)}`}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                    <button
                                      onClick={() => restoreContact(c)}
                                      className="text-xs px-3 py-1 transition-colors"
                                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#3A5E42", border: "1px solid #3A5E42" }}
                                      onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#D4EDD4"; }}
                                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                                    >
                                      복구
                                    </button>
                                    <button
                                      onClick={() => permanentlyDeleteContact(c)}
                                      className="text-xs px-3 py-1 transition-colors"
                                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#F0EEE9", backgroundColor: "#A63D2F", border: "1px solid #A63D2F" }}
                                      onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.85"; }}
                                      onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
                                    >
                                      영구 삭제
                                    </button>
                                  </div>
                                </div>
                                <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                                  {c.message}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}

            {/* ── 후기 검토 탭 ── */}
            {tab === "reviews" && (
              <ReviewsAdminPanel
                reviews={adminReviews}
                filter={reviewFilter}
                onFilter={setReviewFilter}
                onRefresh={fetchAll}
              />
            )}

            {/* ── 예약 관리 탭 ── (2026-09-28: 표 하나 → 공연별 현황·회차·전화 접수·신청 처리 패널) */}
            {tab === "reservations" && (
              <AdminReservationsPanel
                shows={shows}
                reservations={reservations}
                onRefresh={refreshReservations}
                onShowPatched={(id, patch) => setShows((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))}
              />
            )}
          </>
        )}
      </div>

      {/* ── 공연 상세 검토 모달 ── */}
      {reviewShow && (
        <ShowReviewModal
          show={reviewShow}
          onClose={() => setReviewShow(null)}
          onApprove={() => approveShow(reviewShow.id)}
          onReject={() => rejectShow(reviewShow.id, reviewShow.title)}
          onDelete={() => deleteShow(reviewShow)}
          onToggleFeatured={() => toggleFeatured(reviewShow.id, !reviewShow.featured)}
          onEdit={() => { setEditTarget(reviewShow); setReviewShow(null); }}
        />
      )}

      {/* ── 공연 대리 등록 모달 ── */}
      {createShowOpen && (
        <AdminShowCreateModal
          members={members}
          adminUserId={currentUserId}
          onClose={() => setCreateShowOpen(false)}
          onCreated={(created, message) => {
            setShows((prev) => [created, ...prev]);
            setShowsNotice(message);
            setCreateShowOpen(false);
          }}
        />
      )}

      {/* ── 공연 정보 수정 모달 ── */}
      {editTarget && (
        <AdminShowEditModal
          show={editTarget}
          adminUserId={currentUserId}
          onClose={() => setEditTarget(null)}
          onSaved={(updated, message) => {
            setShows((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
            setEditTarget(null);
            setShowsNotice(message);
          }}
        />
      )}

      {/* ── 공연자 변경 모달 ── */}
      {reassignTarget && (
        <OrganizerReassignModal
          show={reassignTarget}
          members={members}
          currentLabel={memberLabel(reassignTarget.organizer_id)}
          onClose={() => setReassignTarget(null)}
          onSubmit={(newOrganizerId) => handleReassign(reassignTarget.id, newOrganizerId)}
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// 공연 상세 검토 모달 — 등록된 모든 정보를 한 화면에서 확인
// ──────────────────────────────────────────────────────────────
function ShowReviewModal({
  show,
  onClose,
  onApprove,
  onReject,
  onDelete,
  onToggleFeatured,
  onEdit,
}: {
  show: Show;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
  onDelete: () => void;
  onToggleFeatured: () => void;
  onEdit: () => void;
}) {
  const genreLabel = show.genre === "기타" ? (show.genre_custom || "기타") : (show.genre ?? "—");

  const InfoRow = ({ label, value }: { label: string; value?: string | null }) => (
    <div>
      <p className="text-xs tracking-wider uppercase mb-1" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
        {label}
      </p>
      <p className="text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
        {value && value.trim() !== "" ? value : <span style={{ color: "#5A4A3E" }}>—</span>}
      </p>
    </div>
  );

  const LinkRow = ({ label, url }: { label: string; url?: string | null }) => (
    <div>
      <p className="text-xs tracking-wider uppercase mb-1" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
        {label}
      </p>
      {url && url.trim() !== "" ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm break-all hover:underline"
          style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563" }}
        >
          {url} ↗
        </a>
      ) : (
        <p className="text-sm" style={{ color: "#5A4A3E" }}>—</p>
      )}
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      style={{ backgroundColor: "rgba(26, 26, 26, 0.6)" }}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto"
        style={{ backgroundColor: "#F0EEE9" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 닫기 버튼 */}
        <button
          type="button"
          onClick={onClose}
          aria-label="닫기"
          className="absolute top-4 right-4 w-9 h-9 flex items-center justify-center text-lg transition-colors z-10"
          style={{ color: "#0B5563", backgroundColor: "#E6E1D6" }}
          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#D4CFC1"; }}
          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "#E6E1D6"; }}
        >
          ✕
        </button>

        <div className="p-6 sm:p-10 space-y-8">
          {/* 헤더 */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <p className="text-xs tracking-[0.3em] uppercase" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                Review
              </p>
              <StatusBadge status={show.status} />
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold mb-2" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#0B5563" }}>
              {show.title}
            </h2>
            {show.subtitle && (
              <p className="text-sm" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E", letterSpacing: "0.1em" }}>
                {show.subtitle}
              </p>
            )}
          </div>

          {/* 포스터 + 핵심 정보 */}
          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-6">
            <div className="aspect-[3/4] overflow-hidden" style={{ backgroundColor: "#D4CFC1" }}>
              {show.poster_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={show.poster_url} alt={show.title} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <p className="text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                    포스터 없음
                  </p>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 content-start">
              <InfoRow label="공연자" value={show.performer_name} />
              <InfoRow label="장르" value={genreLabel} />
              <InfoRow label="구분" value={show.show_category} />
              <InfoRow label="지역" value={show.region} />
              <InfoRow label="대학·학과" value={show.school_department} />
              {/* 공통 포맷 — 읽지 못하는 예전 값은 원문 그대로 보여준다(검토 시 원본 확인 필요) */}
              <InfoRow label="공연 시작" value={formatShowDate(show.schedule_start)} />
              <InfoRow label="공연 종료" value={formatShowDate(show.schedule_end)} />
              <InfoRow label="공연 시간" value={show.show_time} />
              <InfoRow label="러닝 타임" value={show.running_time} />
              <InfoRow label="관람 연령" value={show.age_rating} />
              <InfoRow label="등록일" value={show.created_at.slice(0, 10)} />
            </div>
          </div>

          {/* 장소 */}
          <div className="pt-6" style={{ borderTop: "1px solid #D4CFC1" }}>
            <h3 className="text-sm font-bold mb-4" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#0B5563" }}>
              장소 · 오시는 길
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <InfoRow label="공연장" value={show.venue} />
              <InfoRow label="주소" value={show.venue_address} />
              <div className="sm:col-span-2">
                <InfoRow label="오시는 길" value={show.directions} />
              </div>
              <LinkRow label="카카오맵" url={show.map_kakao_url} />
              <LinkRow label="네이버지도" url={show.map_naver_url} />
            </div>
          </div>

          {/* 작품 */}
          <div className="pt-6" style={{ borderTop: "1px solid #D4CFC1" }}>
            <h3 className="text-sm font-bold mb-4" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#0B5563" }}>
              작품 정보
            </h3>
            <div className="space-y-5">
              <InfoRow
                label="출연진"
                value={show.cast_members && show.cast_members.length > 0 ? show.cast_members.join(", ") : null}
              />
              <div>
                <p className="text-xs tracking-wider uppercase mb-2" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                  작품 소개
                </p>
                <p
                  className="text-sm leading-relaxed whitespace-pre-wrap p-4"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33", backgroundColor: "#E6E1D6" }}
                >
                  {show.description || <span style={{ color: "#5A4A3E" }}>작품 소개가 없습니다.</span>}
                </p>
              </div>
              <LinkRow label="티켓 예매 링크" url={show.ticket_url} />
            </div>
          </div>

          {/* 운영자 픽 토글 — approved 공연만 활성 */}
          {show.status === "approved" && (
            <div
              className="pt-6 flex items-center justify-between gap-4 flex-wrap"
              style={{ borderTop: "1px solid #D4CFC1" }}
            >
              <div className="flex-1 min-w-0">
                <p className="text-xs tracking-wider uppercase mb-1" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                  Editor&apos;s Pick
                </p>
                <p className="text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}>
                  메인 페이지 &lsquo;이번 달 주목할 만한 공연&rsquo; 영역에 노출
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleFeatured}
                className="px-5 py-2 text-xs tracking-wider transition-colors shrink-0"
                style={{
                  fontFamily: "var(--font-noto-sans-kr)",
                  backgroundColor: show.featured ? "#0B5563" : "transparent",
                  color: show.featured ? "#F0EEE9" : "#0B5563",
                  border: `1px solid #0B5563`,
                }}
              >
                {show.featured ? "✓ 픽 등록됨 (해제)" : "픽 등록하기"}
              </button>
            </div>
          )}

          {/* 액션 버튼 */}
          <div className="pt-6 flex flex-col sm:flex-row gap-3" style={{ borderTop: "1px solid #D4CFC1" }}>
            {show.status !== "approved" && (
              <button
                type="button"
                onClick={onApprove}
                className="flex-1 py-3 text-sm tracking-wider transition-colors"
                style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#3A5E42", color: "#F0EEE9" }}
                onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.85"; }}
                onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
              >
                승인하기
              </button>
            )}
            {show.status !== "rejected" && (
              <button
                type="button"
                onClick={onReject}
                className="flex-1 py-3 text-sm tracking-wider transition-colors"
                style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "transparent", color: "#A63D2F", border: "1px solid #A63D2F" }}
                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#EDD4D4"; }}
                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
              >
                반려하기
              </button>
            )}
            <button
              type="button"
              onClick={onEdit}
              className="px-6 py-3 text-sm tracking-wider transition-colors"
              style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "transparent", color: "#0B5563", border: "1px solid #0B5563" }}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "#E6E1D6"; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
            >
              정보 수정
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="px-6 py-3 text-sm tracking-wider transition-colors"
              style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#4A3B33", color: "#F0EEE9" }}
              onMouseEnter={(e) => { e.currentTarget.style.opacity = "0.8"; }}
              onMouseLeave={(e) => { e.currentTarget.style.opacity = "1"; }}
            >
              영구 삭제
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// 후기 검토 패널 — admin reviews 탭
// 사장님 요청: 자동검열 통과 후 부적절한 후기 즉시 삭제 + 계정 제재
// ──────────────────────────────────────────────────────────────
function ReviewsAdminPanel({
  reviews,
  filter,
  onFilter,
  onRefresh,
}: {
  reviews: AdminReviewRow[];
  filter: "hidden" | "public" | "all";
  onFilter: (f: "hidden" | "public" | "all") => void;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const filtered = filter === "all" ? reviews : reviews.filter((r) => r.status === filter);

  const handle = async (id: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(id);
    const res = await fn();
    setToast(res.message);
    setBusy(null);
    if (res.ok) onRefresh();
  };

  return (
    <div>
      {toast && (
        <div
          className="mb-4 px-4 py-3 text-xs"
          style={{
            fontFamily: "var(--font-noto-sans-kr)",
            backgroundColor: "#E6E1D6",
            color: "#4A3B33",
            border: "1px solid #D4CFC1",
          }}
        >
          {toast}
        </div>
      )}

      {/* 필터 */}
      <div className="flex gap-2 mb-6">
        {([
          { key: "hidden", label: `검토 대기 (${reviews.filter((r) => r.status === "hidden").length})` },
          { key: "public", label: `공개 중 (${reviews.filter((r) => r.status === "public").length})` },
          { key: "all", label: `전체 (${reviews.length})` },
        ] as const).map((f) => (
          <button
            key={f.key}
            onClick={() => onFilter(f.key)}
            className="text-xs px-3 py-1.5 transition-colors"
            style={{
              fontFamily: "var(--font-noto-sans-kr)",
              backgroundColor: filter === f.key ? "#0B5563" : "transparent",
              color: filter === f.key ? "#F0EEE9" : "#5A4A3E",
              border: "1px solid #D4CFC1",
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p
          className="text-center py-20 text-sm"
          style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}
        >
          {filter === "hidden" ? "검토 대기 중인 후기가 없습니다." : "표시할 후기가 없습니다."}
        </p>
      ) : (
        <div className="space-y-4">
          {filtered.map((r) => {
            const statusLabel: Record<string, { bg: string; color: string; label: string }> = {
              public: { bg: "#D4EDD4", color: "#3A5E42", label: "공개" },
              hidden: { bg: "#EDD4D4", color: "#A63D2F", label: "검토 대기" },
              blocked: { bg: "#4A3B33", color: "#F0EEE9", label: "차단" },
              pending: { bg: "#E6E1D6", color: "#5A4A3E", label: "대기" },
            };
            const s = statusLabel[r.status] ?? statusLabel.pending;
            const mod = r.moderation as { score?: number; matched?: string[]; source?: string } | null;

            return (
              <div key={r.id} className="p-5" style={{ backgroundColor: "#E6E1D6", border: "1px solid #D4CFC1" }}>
                <div className="flex items-start justify-between mb-3 gap-3 flex-wrap">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1.5">
                      <span
                        className="text-xs px-2 py-0.5"
                        style={{ fontFamily: "var(--font-inter)", backgroundColor: s.bg, color: s.color }}
                      >
                        {s.label}
                      </span>
                      <p className="text-sm font-semibold" style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#4A3B33" }}>
                        {r.profiles?.name || "익명"}
                      </p>
                      <span className="text-xs" style={{ color: "#5A4A3E" }}>
                        · {r.shows?.title ?? "(공연 정보 없음)"}
                      </span>
                    </div>
                    <p className="text-xs" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                      작성: {r.created_at.slice(0, 16).replace("T", " ")} · 신고 {r.report_count}건
                      {mod?.source && ` · 검열 ${mod.source}${mod.score !== undefined ? ` (${(mod.score * 100).toFixed(0)}%)` : ""}`}
                      {mod?.matched && mod.matched.length > 0 && ` · 매칭: ${mod.matched.join(", ")}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {r.status === "hidden" && (
                      <button
                        onClick={() => handle(r.id, () => adminUpdateReviewStatus(r.id, "public"))}
                        disabled={busy === r.id}
                        className="text-xs px-3 py-1 transition-colors"
                        style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#3A5E42", border: "1px solid #3A5E42" }}
                      >
                        공개 복귀
                      </button>
                    )}
                    {r.status === "public" && (
                      <button
                        onClick={() => handle(r.id, () => adminUpdateReviewStatus(r.id, "hidden"))}
                        disabled={busy === r.id}
                        className="text-xs px-3 py-1 transition-colors"
                        style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563", border: "1px solid #0B5563" }}
                      >
                        가리기
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (!confirm("후기를 영구 삭제합니다. 진행하시겠습니까?")) return;
                        handle(r.id, () => adminDeleteReview(r.id));
                      }}
                      disabled={busy === r.id}
                      className="text-xs px-3 py-1 transition-colors"
                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#F0EEE9", backgroundColor: "#A63D2F" }}
                    >
                      삭제
                    </button>
                    <button
                      onClick={() => {
                        const reason = prompt("계정 제재 사유 (선택)") ?? "";
                        if (!confirm(`이 사용자(${r.user_id.slice(0, 8)}…)의 후기 작성을 차단합니다. 진행하시겠습니까?`)) return;
                        handle(r.id, () => adminBanUser(r.user_id, reason));
                      }}
                      disabled={busy === r.id}
                      className="text-xs px-3 py-1 transition-colors"
                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#F0EEE9", backgroundColor: "#4A3B33" }}
                    >
                      계정 제재
                    </button>
                  </div>
                </div>
                <p
                  className="text-sm leading-relaxed whitespace-pre-wrap"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33", wordBreak: "keep-all" }}
                >
                  {r.body}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
