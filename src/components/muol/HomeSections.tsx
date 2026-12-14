/**
 * 무대올림 메인 — 2026-12-14 개편으로 더한 구역들 (서버 컴포넌트).
 *
 * 사장님 토의(선택형 2회): 메인이 부실한 이유 넷(빈 칸·볼거리 없음·첫 방문자가 할 일을 모름·단조로움) 모두 해당.
 *   → 역할별 세 갈래 입구 · 이용 순서 그림 안내 · 장르·지역 입구 · 지난 무대 기록 띠 · 자주 묻는 질문 3개.
 *   디자인은 「구역마다 배경색 리듬」만 먼저(잠금 4색 안: Cloud Dancer·그 짙은 면·청록·Silhouette).
 * 색 위계 B안 그대로 — 읽는 것=먹빛, 누르는 것=청록, 결심하는 것=자두.
 * 첫 화면·유도 문구에 돈 이야기(게재료 없음 등)를 쓰지 않는다(2026-10-06 사장님).
 * 숫자는 데이터에서 읽는다(universities.ts) — 손으로 적지 않는다.
 */
import Link from "next/link";
import Image from "next/image";
import { DEPARTMENTS, REGION_ORDER } from "@/lib/universities";
import { GENRES } from "@/lib/constants";
import { FAQS } from "@/lib/faqs";
import { formatShowPeriod } from "@/lib/showDate";
import type { Show } from "@/types";

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[currentColor]";
const SERIF = "var(--font-noto-serif-kr)";
const SANS = "var(--font-noto-sans-kr)";
const INTER = "var(--font-inter)";

function Eyebrow({ children, onDark = false }: { children: React.ReactNode; onDark?: boolean }) {
  return (
    <p
      className="text-xs tracking-[0.3em] uppercase mb-3"
      /* 밝은 면 = 먹빛 보조(#5F5145), 어두운 면 = 밝은 자두(#E2C3CF, 청록 위 5.19:1) */
      style={{ fontFamily: INTER, color: onDark ? "#E2C3CF" : "#5F5145", fontWeight: 600 }}
    >
      {children}
    </p>
  );
}

function SectionTitle({ children, onDark = false }: { children: React.ReactNode; onDark?: boolean }) {
  return (
    <h2
      className="text-[1.6rem] md:text-[2.1rem] font-bold"
      style={{ fontFamily: SERIF, color: onDark ? "#F0EEE9" : "#2B211C", wordBreak: "keep-all", textWrap: "balance" }}
    >
      {children}
    </h2>
  );
}

// ──────────────────────────────────────────────────
// ① 역할별 세 갈래 입구 — 처음 온 사람이 「나는 어느 쪽인가」부터 고르게
// ──────────────────────────────────────────────────
const DOORS = [
  {
    who: "관객 · 진학을 꿈꾸는 학생",
    title: "공연 보러 왔어요",
    desc: "가까운 대학 무대를 찾아보고, 좌석 신청이 열린 공연은 자리를 미리 맡아 둡니다.",
    main: { href: "/muol/shows", label: "공연 둘러보기" },
    sub: { href: "/muol/archive", label: "지난 공연 보기" },
  },
  {
    who: "학생 공연팀 · 동아리",
    title: "무대를 올리러 왔어요",
    desc: "포스터와 공연 정보를 올리면 운영자가 한 번 더 읽고 다듬어 공연 페이지로 띄웁니다.",
    main: { href: "/muol/performer", label: "무대 올리는 법" },
    sub: { href: "/auth/signup?next=%2Fmypage%3Ftab%3Dperformer", label: "회원가입" },
  },
  {
    who: "학과 사무실 · 조교 · 교수",
    title: "학과 담당자예요",
    desc: "학과 명부에서 우리 학과를 확인하고, 학과 이름으로 공연을 올릴 수 있어요. 공연 홍보물 제작도 맡기실 수 있습니다.",
    main: { href: "/muol/universities", label: "학과 명부에서 찾기" },
    sub: { href: "/muol/production-service", label: "홍보물 제작대행" },
  },
] as const;

export function HomeRoleDoors() {
  return (
    <section className="px-6 md:px-12 lg:px-20 py-16 md:py-24" style={{ backgroundColor: "#E6E1D6" }} aria-labelledby="home-doors">
      <div className="max-w-[1400px] mx-auto">
        <Eyebrow>Where to start</Eyebrow>
        <div id="home-doors">
          <SectionTitle>어떤 일로 오셨나요</SectionTitle>
        </div>
        <ul className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6 mt-8 md:mt-10">
          {DOORS.map((d) => (
            <li key={d.title} className="flex flex-col p-6 md:p-8" style={{ backgroundColor: "#F0EEE9", border: "1px solid #D4CFC1" }}>
              <p className="text-xs mb-3" style={{ fontFamily: SANS, color: "#6B5C50" }}>
                {d.who}
              </p>
              <h3 className="text-xl md:text-[1.4rem] font-semibold mb-3" style={{ fontFamily: SERIF, color: "#2B211C" }}>
                {d.title}
              </h3>
              <p className="text-[15px] leading-relaxed mb-6 flex-1" style={{ fontFamily: SANS, color: "#4A3B33", wordBreak: "keep-all" }}>
                {d.desc}
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <Link
                  href={d.main.href}
                  className={`inline-block px-5 py-3 text-sm transition-transform duration-150 hover:opacity-85 active:scale-[0.98] ${FOCUS}`}
                  style={{ fontFamily: SANS, backgroundColor: "#0B5563", color: "#F0EEE9", fontWeight: 600 }}
                >
                  {d.main.label} →
                </Link>
                <Link
                  href={d.sub.href}
                  className={`text-sm underline underline-offset-4 transition-opacity hover:opacity-75 ${FOCUS}`}
                  style={{ fontFamily: SANS, color: "#0B5563" }}
                >
                  {d.sub.label}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ──────────────────────────────────────────────────
// ② 이용 순서 그림 안내 — 관객 3단계 / 공연팀 3단계 (예전 「올린다·발견한다·예약한다」 띠 자리)
// ──────────────────────────────────────────────────
const FLOWS = [
  {
    who: "관객은",
    steps: [
      { title: "찾기", desc: "지역·장르·학교 이름으로 대학 무대를 좁혀 봅니다." },
      { title: "좌석 신청", desc: "신청이 열린 공연은 이름과 연락처만 남기면 자리를 맡아 둡니다." },
      { title: "관람", desc: "무대를 보고, 남기고 싶은 말은 후기로 남깁니다." },
    ],
  },
  {
    who: "공연팀은",
    steps: [
      { title: "올리기", desc: "회원가입 후 공연자 신청을 하고, 포스터와 공연 정보를 올립니다." },
      { title: "다듬기", desc: "운영자가 한 번 더 읽고 다듬습니다. 보통 영업일 1~3일 걸립니다." },
      { title: "게시", desc: "공연 페이지가 열리고, 원하시면 좌석 신청도 받을 수 있습니다." },
    ],
  },
] as const;

export function HomeHowItWorks() {
  return (
    <section className="px-6 md:px-12 lg:px-20 py-16 md:py-24" style={{ backgroundColor: "#0B5563", color: "#F0EEE9" }} aria-labelledby="home-how">
      <div className="max-w-[1400px] mx-auto">
        <Eyebrow onDark>How it works</Eyebrow>
        <div id="home-how">
          <SectionTitle onDark>무대올림은 이렇게 씁니다</SectionTitle>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-16 mt-10 md:mt-12">
          {FLOWS.map((flow) => (
            <div key={flow.who}>
              <p className="text-base mb-5" style={{ fontFamily: SERIF, color: "#E2C3CF" }}>
                {flow.who}
              </p>
              <ol className="grid grid-cols-1 sm:grid-cols-3 gap-6 sm:gap-4">
                {flow.steps.map((step, i) => (
                  /* 폰: 번호 옆에 글(세로로 길어지지 않게) / sm 이상: 번호와 이음선 위, 글 아래 */
                  <li key={step.title} className="flex gap-4 sm:block">
                    <div className="flex items-center gap-3 sm:mb-3 shrink-0 self-start">
                      <span
                        aria-hidden="true"
                        className="w-10 h-10 shrink-0 flex items-center justify-center text-lg"
                        style={{ border: "1px solid rgba(240,238,233,0.55)", borderRadius: "50%", fontFamily: "var(--font-cormorant)", color: "#F0EEE9" }}
                      >
                        {i + 1}
                      </span>
                      {/* 단계 사이 이음선 — 가로로 놓이는 화면(sm 이상)에서만 */}
                      {i < flow.steps.length - 1 && (
                        <span aria-hidden="true" className="hidden sm:block flex-1 h-px" style={{ backgroundColor: "rgba(240,238,233,0.3)" }} />
                      )}
                    </div>
                    <div>
                      <h3 className="text-lg font-semibold mb-1.5" style={{ fontFamily: SERIF, color: "#F0EEE9" }}>
                        {step.title}
                      </h3>
                      <p className="text-sm leading-relaxed" style={{ fontFamily: SANS, color: "rgba(240,238,233,0.86)", wordBreak: "keep-all" }}>
                        {step.desc}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ──────────────────────────────────────────────────
// ③ 장르·지역 입구 — 장르는 공연 목록으로, 지역은 늘 채워져 있는 학과 명부의 그 지역 칸으로
//    (공연이 적은 동안 지역별 공연 목록은 대부분 비어 있어 빈 화면으로 데려가게 된다)
// ──────────────────────────────────────────────────
export function HomeBrowseEntrances() {
  const deptByRegion = new Map<string, number>();
  for (const d of DEPARTMENTS) deptByRegion.set(d.region, (deptByRegion.get(d.region) ?? 0) + 1);

  return (
    <section className="px-6 md:px-12 lg:px-20 py-16 md:py-24" style={{ backgroundColor: "#E6E1D6" }} aria-labelledby="home-browse">
      <div className="max-w-[1400px] mx-auto">
        <Eyebrow>Browse</Eyebrow>
        <div id="home-browse">
          <SectionTitle>장르로, 지역으로</SectionTitle>
        </div>

        <h3 className="text-base mt-8 md:mt-10 mb-4" style={{ fontFamily: SERIF, color: "#3A2E27" }}>
          장르별 공연
        </h3>
        <ul className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 md:gap-3">
          {GENRES.map((g) => (
            <li key={g}>
              <Link
                href={`/muol/shows?genre=${encodeURIComponent(g)}`}
                className={`flex items-center justify-between px-4 py-4 md:py-5 transition-colors hover:bg-[#D4CFC1] ${FOCUS}`}
                style={{ backgroundColor: "#F0EEE9", border: "1px solid #D4CFC1", fontFamily: SERIF, color: "#2B211C" }}
              >
                <span className="text-[15px] md:text-base">{g}</span>
                <span aria-hidden="true" style={{ color: "#0B5563" }}>→</span>
              </Link>
            </li>
          ))}
        </ul>

        <h3 className="text-base mt-10 mb-1" style={{ fontFamily: SERIF, color: "#3A2E27" }}>
          지역별 학과
        </h3>
        <p className="text-sm mb-4" style={{ fontFamily: SANS, color: "#5F5145" }}>
          무대예술 학과가 있는 대학을 지역마다 모아 두었습니다.
        </p>
        <ul className="flex flex-wrap gap-2">
          {REGION_ORDER.filter((r) => (deptByRegion.get(r) ?? 0) > 0).map((r) => (
            <li key={r}>
              <Link
                href={`/muol/universities#region-${encodeURIComponent(r)}`}
                className={`inline-flex items-baseline gap-1.5 px-3.5 py-2 text-sm transition-colors hover:bg-[#D4CFC1] ${FOCUS}`}
                style={{ backgroundColor: "#F0EEE9", border: "1px solid #D4CFC1", fontFamily: SANS, color: "#2B211C" }}
              >
                {r}
                <span className="text-xs" style={{ color: "#6B5C50" }}>
                  학과 {deptByRegion.get(r)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ──────────────────────────────────────────────────
// ④ 지난 무대 기록 띠 — 끝난 공연이 메인에서 사라지지 않게(「기록한다」)
// ──────────────────────────────────────────────────
export function HomePastStages({ shows }: { shows: Show[] }) {
  if (shows.length === 0) return null;
  return (
    <section className="py-16 md:py-24" style={{ backgroundColor: "#4A3B33", color: "#F0EEE9" }} aria-labelledby="home-past">
      <div className="max-w-[1400px] mx-auto px-6 md:px-12 lg:px-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Eyebrow onDark>Archive</Eyebrow>
            <div id="home-past">
              <SectionTitle onDark>지나간 무대</SectionTitle>
            </div>
            <p className="text-sm mt-3" style={{ fontFamily: SANS, color: "rgba(240,238,233,0.86)", wordBreak: "keep-all" }}>
              막은 내렸지만, 이곳에 남겨 둡니다.
            </p>
          </div>
          <Link
            href="/muol/archive"
            className={`text-sm underline underline-offset-4 transition-opacity hover:opacity-75 ${FOCUS}`}
            style={{ fontFamily: SANS, color: "#F0EEE9" }}
          >
            지난 공연 모두 보기 →
          </Link>
        </div>
      {/* 폰에서는 손가락으로 옆으로 넘기는 띠, 넓은 화면에서는 한 줄 — 제목과 같은 왼쪽 선에서 시작 */}
      <ul className="flex gap-5 md:gap-7 overflow-x-auto mt-8 md:mt-10 pb-2" style={{ scrollbarWidth: "none" }}>
        {shows.map((s) => (
          <li key={s.id} className="shrink-0 w-[150px] md:w-[190px]">
            <Link href={`/muol/shows/${s.id}`} className={`group block ${FOCUS}`}>
              <div className="relative w-full overflow-hidden" style={{ aspectRatio: "3 / 4", backgroundColor: "#2B211C" }}>
                {s.poster_url ? (
                  <Image
                    src={s.poster_url}
                    alt={s.title}
                    fill
                    sizes="(max-width: 767px) 150px, 190px"
                    className="object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                  />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center" style={{ fontFamily: "var(--font-cormorant)", fontSize: "2rem", color: "rgba(240,238,233,0.4)" }}>
                    無
                  </span>
                )}
              </div>
              <p className="mt-3 text-[15px] font-semibold truncate" style={{ fontFamily: SANS, color: "#F0EEE9" }} title={s.title}>
                {s.title}
              </p>
              <p className="mt-1 text-xs truncate" style={{ fontFamily: SANS, color: "rgba(240,238,233,0.8)" }}>
                {[s.school_department || s.performer_name, formatShowPeriod(s.schedule_start, s.schedule_end)].filter(Boolean).join(" · ")}
              </p>
            </Link>
          </li>
        ))}
      </ul>
      </div>
    </section>
  );
}

// ──────────────────────────────────────────────────
// ⑤ 자주 묻는 질문 3개 — 처음 온 사람의 의심부터 (전체는 FAQ 페이지, 구조화 데이터도 그쪽에만 둔다)
// ──────────────────────────────────────────────────
/** 관객 · 공연팀 · 학과 담당자에게 하나씩 — 위 「세 갈래 입구」와 같은 순서 */
const HOME_FAQ_IDS = ["shows-1", "performer-1", "performer-8"];

/** [텍스트](주소) → 텍스트 — 메인 미리보기에서는 링크 없이 읽기만 */
function plain(answer: string): string {
  return answer.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

export function HomeFaqPreview() {
  const items = HOME_FAQ_IDS.map((id) => FAQS.find((f) => f.id === id)).filter((f): f is (typeof FAQS)[number] => !!f);
  if (items.length === 0) return null;
  return (
    <section className="px-6 md:px-12 lg:px-20 py-16 md:py-24" style={{ backgroundColor: "#F0EEE9" }} aria-labelledby="home-faq">
      <div className="max-w-3xl mx-auto">
        <Eyebrow>FAQ</Eyebrow>
        <div id="home-faq">
          <SectionTitle>처음 오셨다면</SectionTitle>
        </div>
        <div className="mt-8" style={{ borderTop: "1px solid #D4CFC1" }}>
          {items.map((f) => (
            <details key={f.id} className="group" style={{ borderBottom: "1px solid #D4CFC1" }}>
              <summary
                className={`flex items-center justify-between gap-4 py-5 cursor-pointer list-none [&::-webkit-details-marker]:hidden ${FOCUS}`}
                style={{ fontFamily: SERIF, color: "#2B211C" }}
              >
                <span className="text-base md:text-lg">{f.question}</span>
                <span aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-45 text-xl" style={{ color: "#0B5563" }}>
                  +
                </span>
              </summary>
              <p className="pb-6 text-[15px] leading-relaxed whitespace-pre-line" style={{ fontFamily: SANS, color: "#4A3B33", wordBreak: "keep-all" }}>
                {plain(f.answer)}
              </p>
            </details>
          ))}
        </div>
        <Link
          href="/muol/faq"
          className={`inline-block mt-8 text-sm underline underline-offset-4 transition-opacity hover:opacity-75 ${FOCUS}`}
          style={{ fontFamily: SANS, color: "#0B5563" }}
        >
          자주 묻는 질문 모두 보기 →
        </Link>
      </div>
    </section>
  );
}
