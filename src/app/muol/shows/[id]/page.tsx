import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import ShowViewTracker from "@/components/ShowViewTracker";
import LikeButton from "@/components/LikeButton";
import ShareButton from "@/components/ShareButton";
import RatingInput from "@/components/RatingInput";
import ReviewInput from "@/components/ReviewInput";
import ReviewList from "@/components/ReviewList";
import ShowCard from "@/components/ShowCard";
import SeatReservationForm from "@/components/SeatReservationForm";
import MobilePartnerStrip from "@/components/MobilePartnerStrip";
import { formatShowPeriod, showDateKey } from "@/lib/showDate";
import { isEnded, extractSchoolName, todayKey } from "@/lib/showFilters";
import { buildBreadcrumbList } from "@/lib/structuredData";
import { buildRatingMap } from "@/lib/ratings";
import { toReviewView, type ReviewView } from "@/lib/reviews";
import type { Show, Review, SessionReservationSummary } from "@/types";

// 좌석 신청 확정 합계·정원·마감여부 요약 (get_show_reservation_summary RPC 반환 shape)
//
// 2026-07-13 버그 메모: 아래 ShowDetailPage 안에서 예전엔 `let reservationSummary: {...} | null = null`
// 로 인라인 선언하고 `summaryData as typeof reservationSummary` 로 캐스팅했다.
// 이 "typeof 자기참조" 패턴이 TypeScript 컴파일러 버그(제어 흐름 분석이 그 대입식 자체를
// 평가하는 시점에 typeof를 순환 참조로 풀면서 타입을 `never`로 좁혀버림)를 유발해
// `reservationSummary?.capacity` 등 이후 모든 프로퍼티 접근이 "does not exist on type 'never'"
// 로 타입에러가 났다(→ `next build`/Vercel 배포가 7/7부터 전부 실패).
// 이름 있는 타입으로 캐스팅하면(= typeof 자기참조를 없애면) 문제가 사라진다.
type ReservationSummary = {
  confirmed_total: number;
  capacity: number | null;
  reservation_closed: boolean;
  /** 회차별 잔여석 — 예약 시스템 B1(2026-07-24). 마이그레이션 전이면 undefined. */
  sessions?: SessionReservationSummary[];
};

const SITE_URL = "https://syus.co.kr";

/** 검색결과·SNS 카드용 한 줄 설명 — 줄바꿈·연속공백을 없애고 길이를 자른다. */
function flatten(text: string | undefined, max: number): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * 공연별 메타데이터 — 2026-08-03 SEO 수정.
 *
 * 이 함수가 없으면 muol/layout.tsx의 alternates.canonical(= /muol)을 그대로 상속해서
 * 모든 공연 상세 페이지가 "나는 /muol의 중복이니 색인하지 말라"고 선언하게 된다.
 * sitemap에는 넣어놓고 정작 페이지가 색인을 거부하던 상태를 여기서 끊는다.
 * 제목·설명·og:url도 전 공연이 동일했던 문제를 함께 해결한다.
 *
 * 조회는 메타에 필요한 컬럼만 가볍게 가져온다(본문은 별도로 select("*") 수행).
 * og:image는 같은 폴더의 opengraph-image.tsx(동적)가 자동으로 붙으므로 여기서 images를 지정하지 않는다.
 * (openGraph에 images 키를 직접 넣는 순간 파일 기반 OG 이미지가 덮여버린다.)
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();

  const { data: show } = await supabase
    .from("shows")
    .select("title, subtitle, description, performer_name, school_department, venue, schedule_start, schedule_end, status")
    .eq("id", id)
    .single();

  const canonical = `${SITE_URL}/muol/shows/${id}`;

  // 2026-11-10 서치콘솔 색인 점검 — 없는 공연은 메타데이터 단계에서 바로 404 화면으로 보낸다.
  // ⚠ 응답 코드는 200으로 남는다(로컬 실측): 루트 loading.tsx가 화면 틀을 먼저 보내고, 구글봇은
  //   메타데이터도 흘려받는 로봇이라 404 코드를 붙일 틈이 없다. 대신 Next가 noindex를 붙여 색인에서 빠진다.
  //   진짜 404 코드가 필요해지면 루트 loading.tsx를 걷어내거나 proxy에서 존재 확인을 해야 한다.
  // 반려·승인 전 공연은 로그인하지 않은 방문자(검색 로봇 포함)에게 본문도 404이므로 같이 보낸다.
  if (!show) notFound();
  if (show.status !== "approved") {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) notFound();
  }

  // 승인 전·반려 공연을 소유자·관리자가 보는 화면 — 검색에 남기지 않는다.
  if (show.status !== "approved") {
    return {
      title: "공연",
      robots: { index: false, follow: false },
      alternates: { canonical },
    };
  }

  // 공연 기간 — 시작만 있으면 시작일, 끝이 다르면 기간으로 표기
  const schedule = show.schedule_start
    ? formatShowPeriod(show.schedule_start, show.schedule_end, { weekday: false })
    : null;

  // 설명 = 작품 소개 앞부분 + 장소·일정. 소개가 비어 있으면 부제 → 소속·공연자 순으로 폴백.
  const facts = [show.venue, schedule].filter(Boolean).join(" · ");
  const intro =
    flatten(show.description, 110) ??
    flatten(show.subtitle, 110) ??
    flatten([show.school_department, show.performer_name].filter(Boolean).join(" "), 110);
  const description =
    [intro, facts].filter(Boolean).join(" · ") ||
    `${show.title} — 무대올림에 올라온 대학 무대예술 공연입니다.`;

  // 제목은 muol/layout.tsx의 title.template("%s · 무대올림")을 타므로 공연명만 넘긴다.
  // og:title은 템플릿이 적용되지 않아 전체 문자열을 직접 적는다(about 페이지와 같은 방식).
  const ogTitle = `${show.title} · 무대올림`;

  // ⚠ Next.js는 openGraph·twitter를 세그먼트 단위로 '통째로 교체'한다(부분 병합 아님).
  //    그래서 layout에 있던 siteName·locale을 여기서 다시 적어주지 않으면 사라진다.
  return {
    title: show.title,
    description,
    alternates: { canonical },
    openGraph: {
      title: ogTitle,
      description,
      url: canonical,
      siteName: "무대올림",
      locale: "ko_KR",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description,
    },
  };
}

export default async function ShowDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  /* 2026-12-03 — 클릭 후 3초 멈춤 점검. 이 페이지는 조회를 하나씩 차례로 기다렸다(공연→사용자→예약요약→별점→
   * 추천 후보→후기→내 후기→내 신고→추천 별점, 최대 9번 왕복). 서버 함수(Vercel iad1, 미국 동부)와 DB 사이를
   * 한 번 오갈 때마다 시간이 붙어, 라이브 실측 3.7~4.2초가 걸렸다. 서로 기다릴 필요가 없는 조회는 한꺼번에 보낸다.
   * 결과·권한 판정은 그대로다 — 순서만 바꿨다. */

  // 공연 조회 (status 무관) + 현재 사용자(권한 체크 + 별점 본인 점수) — 동시에
  const [{ data: show }, { data: { user } }] = await Promise.all([
    supabase.from("shows").select("*").eq("id", id).single(),
    supabase.auth.getUser(),
  ]);

  if (!show) notFound();

  // 비승인 공연은 본인(organizer)이거나 관리자만 볼 수 있음
  if (show.status !== "approved") {
    if (!user) notFound();

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    const isOwner = show.organizer_id === user.id;
    const isAdmin = profile?.role === "admin";
    if (!isOwner && !isAdmin) notFound();
  }

  /* 2026-09-10 점검 — 이미 막을 내린 공연인지 여기서 한 번 판정해 아래 예매 블록에서 쓴다.
   * 그전에는 isEnded가 이 파일에서 추천 공연을 거르는 데에만 쓰였고 예매 조건에는 빠져 있어서,
   * 아카이브나 검색으로 들어온 사람이 지난 공연에 좌석을 신청할 수 있었다 —
   * 신청번호가 발급되고 확인 메일까지 나갔다. 관객은 갈 수 없는 공연을 예약했다고 믿고,
   * 공연팀 명단에는 유령 신청이 쌓인다. 첫 공연이 끝나는 순간부터 바로 일어나는 일이다. */
  const ended = isEnded(show as Show, todayKey());

  // ── 나머지 조회를 한꺼번에 보낸다 (2026-12-03) ──
  // 예약 요약·별점·추천 후보·공개 후기·내 후기·내 신고는 서로의 결과가 필요 없다.
  const approved = show.status === "approved";
  const wantSummary = approved && !ended && show.use_inhouse_reservation !== false;
  const [summaryRes, ratingsRes, candidatesRes, publicReviewsRes, mineRes, reportedRes] = await Promise.all([
    // 좌석 신청 확정 합계·정원·마감여부 — 매진 표시 판단용 (개별 신청자 정보는 노출 안 함)
    wantSummary
      ? supabase.rpc("get_show_reservation_summary", { p_show_id: id })
      : Promise.resolve({ data: null }),
    // 별점 데이터 — 평균·개수·본인 점수
    supabase.from("ratings").select("score, user_id").eq("show_id", id),
    // 추천 공연 후보 — 승인된 다른 공연
    approved
      ? supabase.from("shows").select("*").eq("status", "approved").neq("id", show.id)
      : Promise.resolve({ data: null }),
    // 후기 — 공개
    approved
      ? supabase
          .from("reviews")
          .select("id, show_id, user_id, body, status, report_count, created_at, profiles!inner(name)")
          .eq("show_id", id)
          .eq("status", "public")
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: null }),
    // 본인 후기 (status 무관) — 수정·삭제 가능하도록
    approved && user
      ? supabase
          .from("reviews")
          .select("id, show_id, user_id, body, status, report_count, created_at")
          .eq("show_id", id)
          .eq("user_id", user.id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // 본인 신고 review_id 목록 — reportedByMe 판정
    approved && user
      ? supabase.from("review_reports").select("review_id").eq("reporter_id", user.id)
      : Promise.resolve({ data: null }),
  ]);

  const reservationSummary = (summaryRes.data as ReservationSummary | null) ?? null;

  const ratings = (ratingsRes.data as { score: number; user_id: string }[] | null) ?? [];
  const ratingCount = ratings.length;
  const ratingAvg = ratingCount > 0
    ? ratings.reduce((sum, r) => sum + r.score, 0) / ratingCount
    : null;
  const myScore = user
    ? ratings.find((r) => r.user_id === user.id)?.score ?? null
    : null;

  // 추천 공연 — 같은 학교(+3) / 같은 공연자(+3) / 같은 장르(+2) / 같은 지역(+1)
  // 진행 중·예정 + approved + 자기 자신 제외, 점수 내림차순 상위 6개
  let recommendations: Show[] = [];
  if (approved) {
    const today = todayKey();
    const currentSchool = extractSchoolName(show.school_department);

    const scored = ((candidatesRes.data as Show[] | null) ?? [])
      .filter((s) => !isEnded(s, today))
      .map((s) => {
        let score = 0;
        if (currentSchool) {
          const sSchool = extractSchoolName(s.school_department);
          if (sSchool && sSchool === currentSchool) score += 3;
        }
        if (show.organizer_id && s.organizer_id === show.organizer_id) score += 3;
        if (show.genre && s.genre === show.genre) score += 2;
        if (show.region && s.region === show.region) score += 1;
        return { show: s, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    recommendations = scored.map((x) => x.show);
  }

  // 후기 데이터 — 공개 + 본인 hidden/pending (수정 가능하도록)
  let reviewViews: ReviewView[] = [];
  let myReviewBody: string | null = null;
  if (approved) {
    const myReviewRow = (mineRes.data as Review | null) ?? null;
    myReviewBody = myReviewRow?.body ?? null;

    const reportedSet = new Set<string>();
    ((reportedRes.data as { review_id: string }[] | null) ?? []).forEach((r) =>
      reportedSet.add(r.review_id)
    );

    type PublicRow = Review & { profiles: { name: string | null } | null };
    const publicViews = ((publicReviewsRes.data as PublicRow[] | null) ?? []).map((r) =>
      toReviewView(r, user?.id ?? null, reportedSet)
    );

    // 본인 후기가 hidden/pending 상태면 본인용으로 추가 (public이면 이미 위 목록에 포함됨)
    if (myReviewRow && myReviewRow.status !== "public") {
      const myView = toReviewView(myReviewRow, user!.id, reportedSet);
      reviewViews = [myView, ...publicViews.filter((v) => v.id !== myView.id)];
    } else {
      reviewViews = publicViews;
    }
  }

  // 추천 공연들의 별점 요약 (있을 때만 쿼리) — 추천 목록이 정해져야 알 수 있어 마지막에 한 번
  let recRatingMap = new Map<string, { avg: number; count: number }>();
  if (recommendations.length > 0) {
    const recIds = recommendations.map((r) => r.id);
    const { data: recRatings } = await supabase
      .from("ratings")
      .select("show_id, score")
      .in("show_id", recIds);
    recRatingMap = buildRatingMap(recRatings as { show_id: string; score: number }[] | null);
  }

  // JSON-LD 구조화 데이터 — Schema.org TheaterEvent (Google 검색 Rich Result)
  // 2026-08-03: 점만 하이픈으로 바꾸던 방식 폐기 → showDateKey로 통일.
  // 구글 구조화 데이터는 startDate/endDate가 ISO 8601이어야 인식한다.
  // "2026.5.10"(0 안 채운 값)은 이전 방식으로 "2026-5-10"이 되어 규격 위반이었고,
  // 그러면 공연 리치 결과가 통째로 무시된다. 읽지 못하는 값은 undefined로 빼는 편이 안전하다.
  const normalizeDate = (d?: string) => showDateKey(d) ?? undefined;
  const eventStructuredData = show.status === "approved" ? {
    "@context": "https://schema.org",
    "@type": "TheaterEvent",
    name: show.title,
    description: show.description,
    image: show.poster_url ?? undefined,
    startDate: normalizeDate(show.schedule_start),
    endDate: normalizeDate(show.schedule_end ?? show.schedule_start),
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: {
      "@type": "Place",
      name: show.venue,
      address: show.venue_address ?? show.venue,
    },
    performer: show.performer_name ? {
      "@type": "PerformingGroup",
      name: show.performer_name,
    } : undefined,
    organizer: {
      "@type": "Organization",
      name: "사유유사 SYUS",
      url: "https://syus.co.kr",
    },
    offers: (show.reservation_url || show.ticket_url) ? {
      "@type": "Offer",
      url: show.reservation_url ?? show.ticket_url,
      availability: "https://schema.org/InStock",
      // 관람료는 학교/공연팀 방침에 따라 달라질 수 있어 가격을 단정하지 않는다(법적 리스크 방지).
      // 예약 링크가 있다는 것만 명시하고, 실제 무료 여부는 공연 상세 안내를 따른다.
    } : undefined,
    inLanguage: "ko",
  } : null;

  const breadcrumbData = show.status === "approved"
    ? buildBreadcrumbList([
        { name: "홈", path: "/" },
        { name: "공연", path: "/muol/shows" },
        { name: show.title },
      ])
    : null;

  return (
    <div className="pt-24 md:pt-36 min-h-screen" style={{ backgroundColor: "#F0EEE9" }}>
      {eventStructuredData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(eventStructuredData) }}
        />
      )}
      {breadcrumbData && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbData) }}
        />
      )}
      <ShowViewTracker showId={show.id} />

      {/* 비공개 상태 알림 (소유자/관리자에게만 노출됨) */}
      {show.status !== "approved" && (
        <div
          className="px-6 md:px-12 lg:px-20 py-3"
          style={{
            backgroundColor: show.status === "pending" ? "#E6E1D6" : "#EDD4D4",
            color: show.status === "pending" ? "#0B5563" : "#A63D2F",
          }}
        >
          <div className="max-w-7xl mx-auto text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)" }}>
            <strong>
              {show.status === "pending" ? "🔒 비공개 미리보기 — " : "🚫 반려된 공연 — "}
            </strong>
            {show.status === "pending"
              ? "관리자 승인 대기 중인 공연입니다. 일반 사용자에게는 보이지 않습니다."
              : "관리자가 반려한 공연입니다. 일반 사용자에게는 보이지 않습니다."}
          </div>
        </div>
      )}

      {/* Back */}
      <div className="px-6 md:px-12 lg:px-20 py-8 max-w-7xl mx-auto">
        <Link
          href={show.status === "approved" ? "/muol/shows" : "/muol/performer"}
          className="text-xs tracking-[0.2em] uppercase transition-colors"
          style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}
        >
          ← {show.status === "approved" ? "공연 목록으로" : "공연 관리로"}
        </Link>
      </div>

      <div className="px-6 md:px-12 lg:px-20 pb-24 max-w-7xl mx-auto">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-12 lg:gap-20 items-start">
          {/* Poster */}
          <div className="relative w-full max-w-sm mx-auto md:max-w-none">
            <div className="aspect-[3/4] relative" style={{ backgroundColor: "#E6E1D6" }}>
              {show.poster_url ? (
                <Image
                  src={show.poster_url}
                  alt={show.title}
                  fill
                  sizes="(max-width: 768px) 100vw, 50vw"
                  priority
                  className="object-cover"
                />
              ) : (
                /* 포스터 미등록 — 빈 회색 사각형 대신 제목을 조판해 '타이포 포스터'로 세운다.
                   ShowCard의 같은 자리와 규칙을 맞춘다(직각·무그림자 유지, 글자만 크게). */
                <div
                  className="w-full h-full flex flex-col justify-end p-6 md:p-8"
                  style={{ background: "linear-gradient(160deg, #E6E1D6 0%, #D9D3C4 100%)" }}
                >
                  <span
                    className="text-xs tracking-[0.25em] uppercase mb-3"
                    style={{ fontFamily: "var(--font-inter)", color: "#5F5145" }}
                  >
                    {show.genre || "STAGE"}
                  </span>
                  <span
                    className="text-2xl md:text-3xl leading-snug"
                    style={{
                      fontFamily: "var(--font-noto-serif-kr)",
                      color: "#4A3B33",
                      wordBreak: "keep-all",
                      fontWeight: 700,
                    }}
                  >
                    {show.title}
                  </span>
                </div>
              )}
            </div>
            {show.status === "approved" && (
              <div className="absolute top-3 right-3">
                <LikeButton showId={show.id} size={24} />
              </div>
            )}
          </div>

          {/* Info */}
          <div className="space-y-8">
            <div>
              {show.subtitle && (
                <p className="text-sm italic mb-2" style={{ fontFamily: "var(--font-cormorant)", color: "#5A4A3E" }}>
                  {show.subtitle}
                </p>
              )}
              <h1
                className="text-4xl md:text-5xl font-bold leading-tight mb-2"
                style={{
                  fontFamily: "var(--font-noto-serif-kr)",
                  /* 2026-08-03 색 위계 B안 — 대제목은 먹빛(#2B211C, 13.55:1).
                     청록은 아래 공연자·학교 링크 같은 '누르는 것' 전담으로 남긴다. */
                  color: "#2B211C",
                  /* 긴 공연 제목이 어절 중간에서 잘리지 않도록 (사이트 표준) */
                  wordBreak: "keep-all",
                }}
              >
                {show.title}
              </h1>
              {show.performer_name && (
                <p className="text-sm" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}>
                  by{" "}
                  {show.organizer_id ? (
                    <Link
                      href={`/muol/performer/${show.organizer_id}`}
                      className="transition-colors"
                      /* 본문 속 링크는 색만으로 표시하지 않는다(WCAG 1.4.1).
                         폰에는 hover가 없어 hover:underline만으로는 링크인지 영영 알 수 없다.
                         밑줄은 옅게 깔아 사색적인 톤을 해치지 않는다. */
                      style={{
                        color: "#0B5563",
                        textDecoration: "underline",
                        textDecorationColor: "rgba(11,85,99,0.35)",
                        textUnderlineOffset: "3px",
                      }}
                    >
                      {show.performer_name}
                    </Link>
                  ) : (
                    show.performer_name
                  )}
                </p>
              )}
            </div>

            {/* 카테고리 태그 */}
            {(show.genre || show.region || show.show_category) && (
              <div className="flex flex-wrap gap-2">
                {show.genre && (
                  <span className="px-3 py-1 text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#0B5563", color: "#F0EEE9" }}>
                    {show.genre === "기타" && show.genre_custom ? show.genre_custom : show.genre}
                  </span>
                )}
                {show.show_category && (
                  <span className="px-3 py-1 text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#E6E1D6", color: "#0B5563" }}>
                    {show.show_category}
                  </span>
                )}
                {show.region && (
                  <span className="px-3 py-1 text-xs" style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#0B5563", border: "1px solid #0B5563" }}>
                    {show.region}
                  </span>
                )}
              </div>
            )}

            {/* Meta box */}
            <div className="p-6 space-y-4" style={{ backgroundColor: "#E6E1D6" }}>
              {/* 소속 — 학교명만 추출하여 필터 링크로 (학과명은 함께 표기) */}
              {show.school_department && (
                <div className="grid grid-cols-[88px_1fr] gap-2">
                  <span
                    className="text-xs tracking-wider uppercase pt-0.5"
                    style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}
                  >
                    소속
                  </span>
                  <span
                    className="text-sm leading-relaxed"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}
                  >
                    {(() => {
                      const raw = show.school_department.trim();
                      const schoolName = raw.split(/[\s,·/]/)[0].trim();
                      const rest = raw.slice(schoolName.length).trim();
                      return (
                        <>
                          <Link
                            href={`/muol/shows?school=${encodeURIComponent(schoolName)}`}
                            /* 본문 속 링크 — 위 공연자 링크와 같은 규칙(항상 옅은 밑줄) */
                            style={{
                              color: "#0B5563",
                              textDecoration: "underline",
                              textDecorationColor: "rgba(11,85,99,0.35)",
                              textUnderlineOffset: "3px",
                            }}
                          >
                            {schoolName}
                          </Link>
                          {rest && <span style={{ color: "#5A4A3E", marginLeft: 4 }}>{rest}</span>}
                        </>
                      );
                    })()}
                  </span>
                </div>
              )}

              {[
                show.schedule_start && show.schedule_end
                  ? { label: "공연 기간", value: formatShowPeriod(show.schedule_start, show.schedule_end) }
                  : null,
                show.show_time ? { label: "공연 시간", value: show.show_time } : null,
                show.running_time ? { label: "러닝 타임", value: show.running_time } : null,
                show.age_rating ? { label: "관람 연령", value: show.age_rating } : null,
                { label: "장소", value: show.venue },
                show.venue_address ? { label: "주소", value: show.venue_address } : null,
                show.cast_members?.length
                  ? { label: "출연진", value: show.cast_members.join(", ") }
                  : null,
              ]
                .filter(Boolean)
                .map((item) => (
                  <div key={item!.label} className="grid grid-cols-[88px_1fr] gap-2">
                    <span
                      className="text-xs tracking-wider uppercase pt-0.5"
                      style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}
                    >
                      {item!.label}
                    </span>
                    <span
                      className="text-sm leading-relaxed"
                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33" }}
                    >
                      {item!.value}
                    </span>
                  </div>
                ))}
            </div>

            {/* Description */}
            <div>
              <p className="text-xs tracking-[0.2em] uppercase mb-3" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                작품 소개
              </p>
              <p
                className="text-sm leading-relaxed"
                style={{
                  fontFamily: "var(--font-noto-sans-kr)",
                  color: "#4A3B33",
                  whiteSpace: "pre-wrap",
                  wordBreak: "keep-all",
                }}
              >
                {show.description}
              </p>
            </div>

            {/* Directions */}
            {(show.directions || show.map_kakao_url || show.map_naver_url) && (
              <div>
                <p className="text-xs tracking-[0.2em] uppercase mb-3" style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}>
                  오시는 길
                </p>
                {show.directions && (
                  <p
                    className="text-sm leading-relaxed mb-4"
                    style={{
                      fontFamily: "var(--font-noto-sans-kr)",
                      color: "#4A3B33",
                      whiteSpace: "pre-wrap",
                      wordBreak: "keep-all",
                    }}
                  >
                    {show.directions}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {show.map_kakao_url && (
                    <a
                      href={show.map_kakao_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 text-xs"
                      style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#FEE500", color: "#4A3B33" }}
                    >
                      카카오맵에서 보기 →
                    </a>
                  )}
                  {show.map_naver_url && (
                    <a
                      href={show.map_naver_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-4 py-2 text-xs"
                      /* 네이버 초록(#03C75A) 위 흰 글씨는 1.94:1로 거의 안 읽힌다.
                         짙은 글씨로 바꿔 9.4:1 확보 — 네이버 브랜드 가이드도 초록 위에는 짙은 글씨를 권한다. */
                      style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#03C75A", color: "#1A1A1A" }}
                    >
                      네이버지도에서 보기 →
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Rating — 관람 후 별점 (1인 1평) */}
            {show.status === "approved" && (
              <div className="pt-6" style={{ borderTop: "1px solid #D4CFC1" }}>
                <div className="flex items-baseline justify-between gap-3 flex-wrap mb-2">
                  <p
                    className="text-sm tracking-wide"
                    /* B안 — 읽는 소제목은 먹빛(#3A2E27, 11.32:1) */
                    style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#3A2E27", fontWeight: 600 }}
                  >
                    관람하셨나요? 별점을 남겨주세요.
                  </p>
                  {ratingAvg !== null && (
                    <p
                      className="text-xs"
                      style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}
                    >
                      <span style={{ color: "#5C2A42", fontSize: "0.95rem", marginRight: 4 }}>★</span>
                      <span style={{ color: "#4A3B33", fontWeight: 600 }}>{ratingAvg.toFixed(1)}</span>
                      <span style={{ marginLeft: 4 }}>· {ratingCount}명 평가</span>
                    </p>
                  )}
                </div>
                <p
                  className="text-[0.7rem] mb-4 leading-relaxed"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", wordBreak: "keep-all" }}
                >
                  한 공연당 한 명이 한 번 평가합니다. 다시 누르시면 점수가 갱신되고, 본인 점수는
                  언제든 삭제하실 수 있습니다.
                </p>
                <RatingInput
                  showId={show.id}
                  isLoggedIn={!!user}
                  initialMyScore={myScore}
                />
              </div>
            )}

            {/* Reviews — 공연 후기 (자동 검열 A 사전 + C OpenAI Moderation 2단) */}
            {show.status === "approved" && (
              <div
                className="mt-6 pt-6"
                style={{ borderTop: "1px solid #D4CFC1" }}
              >
                <div className="flex items-baseline justify-between mb-2">
                  <p
                    className="text-sm tracking-wide"
                    /* B안 — 읽는 소제목은 먹빛 */
                    style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#3A2E27", fontWeight: 600 }}
                  >
                    공연 후기
                  </p>
                  <p
                    className="text-[0.7rem]"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E" }}
                  >
                    {reviewViews.filter((r) => r.status === "public").length}개
                  </p>
                </div>
                <p
                  className="text-[0.7rem] mb-4 leading-relaxed"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", wordBreak: "keep-all" }}
                >
                  비방·욕설·차별 표현은 자동 차단되며, 누락된 부적절 후기는 신고하시면 운영자가 영업일 기준 1~3일 안에 확인합니다.
                  본인이 작성한 후기는 언제든 삭제할 수 있습니다.
                </p>

                <div className="mb-6">
                  <ReviewInput
                    showId={show.id}
                    isLoggedIn={!!user}
                    initialBody={myReviewBody}
                  />
                </div>

                <ReviewList showId={show.id} reviews={reviewViews} />
              </div>
            )}

            {/* Share — 공유 링크는 308 리다이렉트되는 구 경로(/shows/…)가 아니라 현재 경로를 그대로 준다 (2026-08-03) */}
            {show.status === "approved" && (
              <ShareButton url={`${SITE_URL}/muol/shows/${show.id}`} />
            )}

            {/* 막을 내린 공연 — 신청 자리에 관람 후 남길 자리를 대신 둔다.
                별점·후기 블록은 이 위에 이미 있으므로 그리로 시선을 넘긴다. */}
            {show.status === "approved" && ended && (
              <div
                className="pt-2 px-4 py-4"
                style={{ backgroundColor: "#E6E1D6" }}
              >
                <p
                  className="text-sm leading-relaxed"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#4A3B33", wordBreak: "keep-all" }}
                >
                  이미 막을 내린 공연입니다. 보셨다면 별점과 후기를 남겨주십시오 — 다음에 이 무대를 찾는 분께 남습니다.
                </p>
              </div>
            )}

            {/* CTA */}
            {show.status === "approved" && !ended && show.use_inhouse_reservation !== false && (
              <div className="pt-2 flex flex-col sm:flex-row gap-3 items-start">
                <SeatReservationForm
                  showId={show.id}
                  defaultName={user?.user_metadata?.name as string | undefined}
                  initialCapacity={reservationSummary?.capacity ?? show.capacity ?? null}
                  initialConfirmedTotal={reservationSummary?.confirmed_total ?? 0}
                  initialReservationClosed={reservationSummary?.reservation_closed ?? show.reservation_closed ?? false}
                  initialSessions={reservationSummary?.sessions ?? []}
                  isLoggedIn={!!user}
                />
                <Link
                  href="/muol/contact"
                  className="px-8 py-4 text-sm tracking-wider text-center transition-transform duration-150 hover:opacity-75 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[currentColor]"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", border: "1px solid #D4CFC1", color: "#4A3B33" }}
                >
                  문의하기
                </Link>
              </div>
            )}
            {show.status === "approved" && !ended && show.use_inhouse_reservation !== false && (
              <p
                className="text-xs leading-relaxed pt-2"
                style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", wordBreak: "keep-all" }}
              >
                ⓘ 신청은 좌석을 희망하신다는 접수이며, 실제 입장이 100% 보장되는 것은 아닙니다.
                입력하신 이름·연락처는 이 공연의 좌석 신청 확인 목적으로만 쓰입니다.
              </p>
            )}

            {/* 자체 예약 미사용 공연 — 기존 외부 링크 방식 (전환기 호환) */}
            {show.status === "approved" && !ended && show.use_inhouse_reservation === false && (
              <div className="pt-2 flex flex-col sm:flex-row gap-3">
                {show.reservation_url ? (
                  <a
                    href={show.reservation_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-8 py-4 text-sm tracking-wider text-center transition-transform duration-150 hover:opacity-85 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[currentColor]"
                    style={{
                      fontFamily: "var(--font-noto-sans-kr)",
                      backgroundColor: "#5C2A42",
                      color: "#F0EEE9",
                      fontWeight: 600,
                    }}
                  >
                    좌석 예약하기 →
                  </a>
                ) : show.ticket_url ? (
                  <a
                    href={show.ticket_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-8 py-4 text-sm tracking-wider text-center transition-transform duration-150 hover:opacity-85 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[currentColor]"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#0B5563", color: "#F0EEE9" }}
                  >
                    티켓 예매하기 →
                  </a>
                ) : (
                  <span
                    className="px-8 py-4 text-sm tracking-wider text-center cursor-not-allowed"
                    style={{ fontFamily: "var(--font-noto-sans-kr)", backgroundColor: "#D4CFC1", color: "#5A4A3E" }}
                    aria-disabled="true"
                  >
                    예약 링크 없음
                  </span>
                )}
                <Link
                  href="/muol/contact"
                  className="px-8 py-4 text-sm tracking-wider text-center transition-transform duration-150 hover:opacity-75 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[currentColor]"
                  style={{ fontFamily: "var(--font-noto-sans-kr)", border: "1px solid #D4CFC1", color: "#4A3B33" }}
                >
                  문의하기
                </Link>
              </div>
            )}

            {/* 외부 예약 폼 PII 고지 (법무·CS 권고) */}
            {show.status === "approved" && show.use_inhouse_reservation === false && show.reservation_url && (
              <p
                className="text-xs leading-relaxed pt-2"
                style={{ fontFamily: "var(--font-noto-sans-kr)", color: "#5A4A3E", wordBreak: "keep-all" }}
              >
                ⓘ 외부 예약 폼(구글폼·네이버폼 등)으로 이동합니다. 입력하신 개인정보는 무대올림이
                보관하지 않으며, 해당 폼을 운영하는 공연자(주최 측)가 직접 관리합니다.
              </p>
            )}
          </div>
        </div>

        {/* 제휴 · 광고 (모바일·태블릿 전용, 1280px 미만) — PC에서는 뜨지 않는다.
            자리 규칙: 좌석 신청·문의 버튼보다 반드시 아래. 관객이 공연 정보를 다 읽고
            행동한 뒤에 만나는 자리여야 한다. 추천 공연 위에 두는 이유는, 추천 카드가
            길어서 그 아래로 내리면 대부분 도달하지 못하기 때문이다.
            승인된 공연에서만 — 심사 중·반려 공연은 본인·관리자만 보는 화면이라 제외. */}
        {show.status === "approved" && <MobilePartnerStrip />}

        {/* 추천 공연 — 매칭 결과 있을 때만 노출 */}
        {recommendations.length > 0 && (
          <section
            className="mt-24 pt-12"
            style={{ borderTop: "1px solid #D4CFC1" }}
          >
            <div className="mb-10">
              <p
                className="text-xs tracking-[0.3em] uppercase mb-3"
                style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}
              >
                Related
              </p>
              <h2
                className="text-2xl md:text-3xl font-bold"
                /* B안 — 섹션 제목은 먹빛 소제목 */
                style={{ fontFamily: "var(--font-noto-serif-kr)", color: "#3A2E27" }}
              >
                이런 공연도 어떠세요
              </h2>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-12">
              {recommendations.map((s) => (
                <ShowCard key={s.id} show={s} rating={recRatingMap.get(s.id) ?? null} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
