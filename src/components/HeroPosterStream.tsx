"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatShowDate } from "@/lib/showDate";

/** 한 세트(공연 n편)가 왼쪽으로 한 바퀴 흘러가는 시간. 데스크톱 CSS(64s)와 같은 속도로 맞춘다. */
const FLOW_SECONDS = 64;
/** 터치 모드에서 깔아 두는 카드 수(복제 포함). 손가락으로 세게 튕겨도 끝에 닿지 않을 만큼. */
const TOUCH_CARD_TARGET = 30;
/** 손을 떼고 미끄러짐까지 멈춘 뒤, 다시 흐르기 전까지 쉬는 시간. */
const RESUME_DELAY_MS = 900;
/** 다시 흐를 때 속도를 0에서 제 속도로 끌어올리는 시간 — 툭 튀어나가지 않게. */
const RAMP_MS = 700;
/** scrollend를 모르는 옛 브라우저에서 「스크롤이 멈췄다」고 볼 무소식 시간. */
const SETTLE_MS = 180;

/** pending = 서버 그림·마운트 전 / desktop = 지금까지의 CSS 흐름 / touch = 손가락 스크롤 + 자동 흐름 */
type Mode = "pending" | "desktop" | "touch";

export type StreamItem = {
  id: string;
  title: string;
  poster_url: string | null;
  performer_name: string | null;
  schedule_start: string | null;
  venue: string | null;
};

/**
 * 무대올림 — 히어로 포스터 가로 흐름 + 카드별 둥둥 떠다니는 효과.
 * 사장님 요청: 포스터들이 물 위에 둥둥 떠다니듯이 유영하는 시각효과.
 * 가로 무한 흐름(track) + 각 카드별 floating(translateY + rotate 미세 회전, phase·duration 무작위).
 * 접근성: prefers-reduced-motion 시 두 애니메이션 모두 정지.
 *
 * 2026-12-03 사장님: 폰에서 띠를 손가락으로 밀면 포스터가 멈춘 채 3초간 꼼짝하지 않았다.
 *   원인 — 띠가 overflow:hidden + CSS translateX 애니메이션이라 손가락으로 움직일 길이 아예 없었고,
 *   손이 닿으면 애니메이션을 멈췄다가 손을 뗀 뒤 setTimeout(3000)으로 재개했다(아래 desktop 경로에 남아 있는 로직).
 * 터치 기기(hover 없음)는 이제 「터치 모드」로 바꾼다:
 *   - 띠를 브라우저 기본 가로 스크롤(overflow-x:auto)로 연다. 손가락 따라가기·손 뗀 뒤 관성은 브라우저가 한다
 *     (직접 드래그·관성을 짜면 폰마다 손맛이 어긋나고, 클릭/드래그 판별도 브라우저가 대신 해 준다 — 밀면 클릭이 안 나간다).
 *   - 자동 흐름은 rAF로 트랙에 transform만 조금씩 준다(소수점 이동이라 부드럽다). 스크롤 위치는 건드리지 않는다.
 *   - 손이 닿는 순간 그때까지 흐른 거리를 scrollLeft로 옮겨 담고(화면은 그대로) 자동 흐름을 멈춘다.
 *     스크롤(관성 포함)이 끝나면(scrollend, 없으면 무소식 180ms) 0.9초 쉬고 속도를 천천히 올리며 다시 흐른다.
 *   - 같은 세트를 여러 벌 깔고 가운데 벌에서 시작한다. 멈출 때마다 한 세트 폭만큼 조용히 되돌려 놓으므로
 *     어느 쪽으로 밀어도 끝에 닿지 않고, 되돌릴 때 화면이 튀지 않는다(벌마다 똑같은 그림).
 *   - scroll-snap은 쓰지 않는다 — 스냅은 프로그램이 옮긴 위치까지 다시 끌어당겨 자동 흐름과 싸운다.
 *   - touch-action: manipulation — 가로·세로 밀기와 두 손가락 확대는 그대로, 두 번 탭 확대만 끈다(MDN).
 *     세로로 밀면 페이지가 그대로 내려간다.
 * 데스크톱(hover 있음)은 지금까지와 똑같다(CSS 흐름 + 마우스 올리면 멈춤).
 */
export default function HeroPosterStream({ items }: { items: StreamItem[] }) {
  // 마운트 후에만 모드 결정·애니메이션 활성화 — SSR/CSR 시점차로 인한 시각 점프 방지
  const [mode, setMode] = useState<Mode>("pending");
  useEffect(() => {
    setMode(window.matchMedia("(hover: none)").matches ? "touch" : "desktop");
  }, []);

  const wrapRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const n = items.length;
  // 2026-12-14 사장님: 공연이 하나만 남으면 왼쪽에 붙어 흐르지 말고 히어로 가운데에 놓는다.
  //   한 편을 복제해 흘리면 같은 포스터가 줄지어 지나가 「여러 편」처럼 보이고, 데스크톱은 왼쪽에서만 맴돌았다.
  //   → 복제·가로 흐름·손가락 스크롤을 모두 끄고 한 장만 가운데에 둔다(제자리 출렁임만 남긴다).
  //   두 편 이상이 되면 자동으로 원래 흐름으로 돌아간다.
  const single = n === 1;
  // 터치 모드는 여러 벌을 깔고 가운데 벌(c0)을 화면 왼쪽에 둔다. 데스크톱은 지금처럼 두 벌(c0, c1).
  const copies = single ? 1 : mode === "touch" ? Math.max(5, Math.ceil(TOUCH_CARD_TARGET / Math.max(n, 1))) : 2;
  const before = !single && mode === "touch" ? Math.floor(copies / 2) : 0;

  // 터치 모드로 바뀌는 순간 — 앞쪽에 벌이 붙어 밀린 만큼 스크롤을 옮겨, 보던 그림(c0) 그대로 둔다.
  // c0 카드의 key가 바뀌지 않으므로 이미 받은 포스터 이미지도 다시 받지 않는다.
  useLayoutEffect(() => {
    if (mode !== "touch" || single) return;
    const wrap = wrapRef.current;
    const track = trackRef.current;
    if (!wrap || !track || track.children.length <= n) return;
    const setW =
      (track.children[n] as HTMLElement).offsetLeft - (track.children[0] as HTMLElement).offsetLeft;
    wrap.scrollLeft = before * setW;
  }, [mode, n, before, single]);

  // 터치 모드 엔진 — 자동 흐름(rAF·transform) ↔ 손가락(브라우저 기본 스크롤) 주고받기
  useEffect(() => {
    if (mode !== "touch" || n === 0 || single) return;
    const wrap = wrapRef.current;
    const track = trackRef.current;
    if (!wrap || !track) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const supportsScrollEnd = "onscrollend" in window;

    const measure = () =>
      track.children.length > n
        ? (track.children[n] as HTMLElement).offsetLeft - (track.children[0] as HTMLElement).offsetLeft
        : 0;

    let setW = measure();
    let offset = 0; // 자동 흐름이 transform으로 민 거리(px, 소수점)
    let running = !reduceMotion;
    let touching = false;
    let visible = true;
    let rampFrom = performance.now();
    let last = 0;
    let raf = 0;
    let ignoreScrollUntil = 0;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;

    const setScroll = (x: number) => {
      ignoreScrollUntil = performance.now() + 80; // 우리가 옮긴 스크롤은 「사람이 밀었다」로 치지 않는다
      wrap.scrollLeft = x;
    };

    // 가운데 벌 근처로 한 세트 폭 단위로 되돌린다 — 그림이 같아 화면은 그대로다.
    const normalizedTarget = (x: number) => {
      if (!setW) return x;
      const k = Math.round((x - before * setW) / setW);
      return x - k * setW;
    };

    // 흐른 거리(transform)를 스크롤 위치로 옮겨 담는다 — 같은 프레임 안에서라 깜빡임이 없다.
    const bake = () => {
      const target = normalizedTarget(wrap.scrollLeft + offset);
      offset = 0;
      track.style.transform = "";
      if (Math.abs(target - wrap.scrollLeft) >= 0.5) setScroll(target);
    };

    const tick = (ts: number) => {
      raf = 0;
      if (!running || !visible || !setW) {
        last = 0;
        return;
      }
      const dt = last ? Math.min(ts - last, 64) : 0;
      last = ts;
      const r = Math.min(1, Math.max(0, (ts - rampFrom) / RAMP_MS));
      const ease = r * r * (3 - 2 * r);
      offset += (setW / FLOW_SECONDS) * (dt / 1000) * ease;
      if (offset >= setW) offset -= setW; // 한 세트 돌면 0으로 — 같은 그림이라 이음매가 안 보인다
      track.style.transform = `translate3d(${-offset}px, 0, 0)`;
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!raf && running && visible) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    };

    const clearTimers = () => {
      if (settleTimer) clearTimeout(settleTimer);
      if (resumeTimer) clearTimeout(resumeTimer);
      settleTimer = resumeTimer = null;
    };

    const enterUser = () => {
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = null;
      if (running) {
        running = false;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      }
      bake();
      wrap.classList.add("is-touch-paused");
    };

    const resume = () => {
      resumeTimer = null;
      if (touching) return;
      wrap.classList.remove("is-touch-paused");
      if (reduceMotion) return;
      running = true;
      rampFrom = performance.now();
      start();
    };

    const onSettle = () => {
      settleTimer = null;
      if (touching || running) return;
      const target = normalizedTarget(wrap.scrollLeft);
      if (Math.abs(target - wrap.scrollLeft) >= 0.5) setScroll(target);
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(resume, RESUME_DELAY_MS);
    };
    const scheduleSettle = () => {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(onSettle, SETTLE_MS);
    };

    const onTouchStart = () => {
      touching = true;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = null;
      enterUser();
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      touching = false;
      // 그냥 톡 누른 경우엔 스크롤이 없어 scrollend가 오지 않는다 — 타이머로도 받는다.
      scheduleSettle();
    };
    const onScroll = () => {
      if (performance.now() < ignoreScrollUntil) return;
      // 자동 흐름은 스크롤 위치를 안 건드리므로, 여기 오는 스크롤은 사람(손가락·키보드 초점 이동)이다.
      if (running) enterUser();
      if (supportsScrollEnd) {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = null;
      } else if (!touching) {
        scheduleSettle();
      }
    };
    const onScrollEnd = () => {
      if (performance.now() < ignoreScrollUntil) return;
      if (!touching) onSettle();
    };

    const ro = new ResizeObserver(() => {
      // 화면 폭이 바뀌면 카드 폭(220/280/320)이 달라질 수 있다 — 흐른 거리를 담아 두고 다시 잰다.
      bake();
      setW = measure();
      const target = normalizedTarget(wrap.scrollLeft);
      if (Math.abs(target - wrap.scrollLeft) >= 0.5) setScroll(target);
    });
    ro.observe(wrap);

    // 화면 밖으로 지나가면 흐름 계산도 쉰다(배터리).
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start();
    });
    io.observe(wrap);

    wrap.addEventListener("touchstart", onTouchStart, { passive: true });
    wrap.addEventListener("touchend", onTouchEnd, { passive: true });
    wrap.addEventListener("touchcancel", onTouchEnd, { passive: true });
    wrap.addEventListener("scroll", onScroll, { passive: true });
    if (supportsScrollEnd) wrap.addEventListener("scrollend", onScrollEnd);

    start();

    return () => {
      if (raf) cancelAnimationFrame(raf);
      clearTimers();
      ro.disconnect();
      io.disconnect();
      wrap.removeEventListener("touchstart", onTouchStart);
      wrap.removeEventListener("touchend", onTouchEnd);
      wrap.removeEventListener("touchcancel", onTouchEnd);
      wrap.removeEventListener("scroll", onScroll);
      wrap.removeEventListener("scrollend", onScrollEnd);
      track.style.transform = "";
      wrap.classList.remove("is-touch-paused");
    };
  }, [mode, n, before, single]);

  // ── 아래는 데스크톱(hover 있는 기기) 경로 — 2026-12-03 이전 그대로 ──
  // 터치 기기 정지 — hover가 없는 폰에서는 손이 닿는 순간 흐름을 멈춘다.
  // 누르려는 포스터가 움직이면 오조작이 난다. 손을 뗀 뒤 잠시 있다가 다시 흐른다.
  // (지금은 터치스크린 노트북처럼 hover가 있는 기기에서 화면을 만질 때만 쓰인다.)
  const [touchPaused, setTouchPaused] = useState(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const holdStream = () => {
    if (resumeTimer.current) {
      clearTimeout(resumeTimer.current);
      resumeTimer.current = null;
    }
    setTouchPaused(true);
  };
  const releaseStream = () => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setTouchPaused(false), 3000);
  };

  useEffect(() => () => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
  }, []);

  if (items.length === 0) return null;

  // 무한 루프를 위해 세트 복제 — 데스크톱 두 벌(c0·c1), 터치 모드는 c0 앞뒤로 여러 벌.
  // idx = 벌 번호 × n + 순번. c0·c1의 idx(=key)는 예전과 같아서, 모드가 바뀌어도 그 카드들은 다시 그려지지 않는다.
  const duplicated: { item: StreamItem; idx: number }[] = [];
  for (let c = -before; c < copies - before; c++) {
    items.forEach((item, i) => duplicated.push({ item, idx: c * n + i }));
  }
  const isTouch = mode === "touch" && !single;
  // 한 편일 때는 흐름이 없으므로 멈춤 처리도 필요 없다 — 손을 대도 아무것도 바꾸지 않는다.
  const flowClass = single
    ? " is-single"
    : `${mode === "desktop" ? " is-animated" : ""}${isTouch ? " is-touch-scroll" : ""}${touchPaused ? " is-touch-paused" : ""}`;

  return (
    <div
      ref={wrapRef}
      className={`hero-stream-wrapper${flowClass}`}
      onTouchStart={isTouch || single ? undefined : holdStream}
      onTouchEnd={isTouch || single ? undefined : releaseStream}
      onTouchCancel={isTouch || single ? undefined : releaseStream}
    >
      <div className="hero-stream-track" ref={trackRef}>
        {duplicated.map(({ item, idx }) => {
          const pos = ((idx % n) + n) % n; // 세트 안 순번(0~n-1)
          // 터치 모드는 멈출 때마다 한 세트 폭씩 조용히 되돌리므로, 벌마다 출렁임·기울기까지 똑같아야 이음매가 안 보인다
          // → 세트 안 순번으로 정한다. 데스크톱은 예전 그대로 전체 순번(idx). c0은 두 값이 같다.
          const seed = isTouch ? pos : idx;
          // 카드별 둥둥 위상 분산 — 진폭·지연·주기 무작위 느낌
          const phase = seed % 5;
          const bobDelay = `${-phase * 1.7}s`;
          const bobDuration = `${6.4 + (phase % 3) * 0.9}s`;
          // 카드별 미세한 초기 회전 — 정렬되지 않은 느낌
          const baseTilt = ((seed % 7) - 3) * 0.6;
          const rank = pos + 1;
          return (
            <Link
              key={`${item.id}-${idx}`}
              href={`/muol/shows/${item.id}`}
              className="hero-stream-card group"
            >
              <div
                className="hero-card-bob"
                style={{
                  animationDelay: bobDelay,
                  animationDuration: bobDuration,
                  ["--base-tilt" as string]: `${baseTilt}deg`,
                }}
              >
                <div className="hero-stream-poster">
                  {item.poster_url ? (
                    <Image
                      src={item.poster_url}
                      alt={item.title}
                      fill
                      sizes="(max-width: 767px) 220px, (max-width: 1279px) 280px, 320px"
                      className="object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                      /* 2026-09-10 모바일 점검 — 여기만 unoptimized였다.
                         홈 첫 화면에서 원본 포스터 5장(복제 포함 10칸)을 그대로 내려받고 있었고,
                         폰에서 첫 화면이 뜨는 데 가장 오래 걸리는 자리가 바로 이 띠였다.
                         폐기된 HeroUnveilScroll도 같은 이유(5장 동시 로드)로 렉을 겪었다는 기록이 있다.
                         이제 Next 이미지 최적화를 그대로 태우고(=위 sizes만큼만 내려받음),
                         눈에 처음 걸리는 두 장만 priority로 먼저 부른다. */
                      priority={idx < 2}
                    />
                  ) : (
                    <div className="hero-stream-placeholder">
                      <span style={{ fontFamily: "var(--font-cormorant)", fontSize: "2.4rem" }}>
                        無
                      </span>
                    </div>
                  )}
                  {/* 랭크 배지 (1~5) — 데스크톱은 첫 벌에만(예전 그대로).
                      터치 모드는 가운데 벌에서 시작하고 손으로 앞뒤 벌을 오가므로 모든 벌에 단다. */}
                  {/* 한 편뿐일 때 「1」 순위 배지는 비교 대상이 없어 뜻이 없다 — 달지 않는다. */}
                  {!single && (isTouch || (idx >= 0 && idx < n)) && (
                    <div className="hero-stream-rank">
                      <span style={{ fontFamily: "var(--font-cormorant)" }}>
                        {rank}
                      </span>
                    </div>
                  )}
                </div>
                <div className="hero-stream-caption">
                  <p className="hero-stream-title" title={item.title}>
                    {item.title}
                  </p>
                  <p className="hero-stream-meta">
                    {[
                      item.performer_name,
                      // 2026-08-03: slice(2,10) 자리수 자르기 폐기.
                      // 값이 "2026.5.10"처럼 0을 안 채운 옛 형식이면 엉뚱한 글자가 잘려나갔다.
                      formatShowDate(item.schedule_start, { weekday: false }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      <style>{`
        .hero-stream-wrapper {
          overflow: hidden;
          width: 100%;
          mask-image: linear-gradient(to right, transparent 0%, black 5%, black 95%, transparent 100%);
          -webkit-mask-image: linear-gradient(to right, transparent 0%, black 5%, black 95%, transparent 100%);
          /* 2026-09-10 모바일 점검 — 폰에서 첫 화면에 H1·CTA가 들어오지 않았다.
             띠의 위아래 패딩이 64px를 먹고 있어 그만큼 아래 글이 밀려났다.
             폰에서만 줄이고, 가로가 남는 768px 이상은 원래대로 둔다. */
          padding: 8px 0 14px;
        }
        @media (min-width: 768px) {
          .hero-stream-wrapper { padding: 28px 0 36px; }
        }
        .hero-stream-track {
          display: flex;
          gap: 36px;
          width: max-content;
        }
        .hero-stream-wrapper.is-animated .hero-stream-track {
          animation: hero-stream-flow 64s linear infinite;
        }
        @media (hover: hover) {
          .hero-stream-wrapper:hover .hero-stream-track {
            animation-play-state: paused;
          }
        }
        /* 터치 모드 — 브라우저 기본 가로 스크롤(손가락 따라가기·관성은 브라우저 몫). 스크롤바는 숨긴다. */
        .hero-stream-wrapper.is-touch-scroll {
          overflow-x: auto;
          overflow-y: hidden;
          overscroll-behavior-x: contain;
          touch-action: manipulation;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
        }
        .hero-stream-wrapper.is-touch-scroll::-webkit-scrollbar { display: none; }
        .hero-stream-wrapper.is-touch-scroll .hero-stream-track { will-change: transform; }
        .hero-stream-wrapper.is-touch-scroll .hero-card-bob {
          animation: hero-card-bob 7s ease-in-out infinite alternate;
        }
        /* 2026-12-14 — 한 편뿐일 때: 가운데 한 장, 가장자리 흐림 없음, 제자리 출렁임만. */
        .hero-stream-wrapper.is-single {
          mask-image: none;
          -webkit-mask-image: none;
        }
        .hero-stream-wrapper.is-single .hero-stream-track {
          width: 100%;
          justify-content: center;
        }
        .hero-stream-wrapper.is-single .hero-card-bob {
          animation: hero-card-bob 7s ease-in-out infinite alternate;
        }
        .hero-stream-wrapper.is-touch-paused .hero-stream-track,
        .hero-stream-wrapper.is-touch-paused .hero-card-bob {
          animation-play-state: paused;
        }
        .hero-stream-card {
          display: block;
          flex-shrink: 0;
          width: 220px;
          color: #4A3B33;
        }
        @media (min-width: 768px) {
          .hero-stream-card { width: 280px; }
        }
        @media (min-width: 1280px) {
          .hero-stream-card { width: 320px; }
        }
        .hero-card-bob {
          transform: rotate(var(--base-tilt, 0deg));
          will-change: transform;
          transform-origin: center 60%;
        }
        .hero-stream-wrapper.is-animated .hero-card-bob {
          animation: hero-card-bob 7s ease-in-out infinite alternate;
        }
        @media (hover: hover) {
          .hero-stream-wrapper:hover .hero-card-bob {
            animation-play-state: paused;
          }
        }
        .hero-stream-poster {
          position: relative;
          width: 100%;
          /* 2026-09-10 — 사이트의 다른 포스터(ShowCard)는 전부 3:4인데 여기만 4:5였다.
             같은 포스터가 홈 첫 화면과 목록에서 다른 비율로 잘려 보였다. 사이트 표준으로 맞춘다. */
          aspect-ratio: 3 / 4;
          overflow: hidden;
          background: #4A3B33;
          box-shadow:
            0 10px 24px rgba(74, 59, 51, 0.18),
            0 3px 6px rgba(74, 59, 51, 0.12);
        }
        .hero-stream-placeholder {
          width: 100%;
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: rgba(248, 249, 252, 0.4);
          background: linear-gradient(135deg, #4A3B33 0%, #0B5563 100%);
        }
        .hero-stream-rank {
          position: absolute;
          top: 12px;
          left: 12px;
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #5C2A42;
          color: #F0EEE9;
          font-size: 1.4rem;
          font-weight: 700;
          line-height: 1;
        }
        .hero-stream-caption {
          padding-top: 10px;
        }
        .hero-stream-title {
          font-family: var(--font-pretendard);
          font-size: 1rem;
          font-weight: 600;
          /* 2026-09-10 — 청록(#0B5563)이던 것을 ShowCard 카드 제목과 같은 먹빛으로.
             목록에서는 먹빛, 홈 히어로에서는 청록이라 같은 공연 제목이 화면마다 달랐다.
             포스터가 주인공이어야 하는 자리에서 제목이 먼저 튀던 문제도 함께 가라앉는다. */
          color: #4A3B33;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          letter-spacing: -0.015em;
        }
        .hero-stream-meta {
          font-family: var(--font-pretendard);
          font-size: 0.75rem;
          /* 구 rgba(74,59,51,0.65) — 배경 위 실효 3.61:1로 본문 최소선(4.5:1) 미달이었다.
             투명도가 대비를 그대로 갉아먹던 자리라, globals.css의 캡션 한계선 토큰
             --c-text-faint(#6B5C50, 5.54:1)로 올린다. */
          color: #6B5C50;
          margin-top: 6px;
          letter-spacing: 0.02em;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        @media (min-width: 768px) {
          .hero-stream-caption { padding-top: 18px; }
          .hero-stream-meta { margin-top: 8px; }
        }
        @keyframes hero-stream-flow {
          0%   { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        @keyframes hero-card-bob {
          0%   { transform: translateY(-7px) rotate(calc(var(--base-tilt, 0deg) - 1.1deg)); }
          50%  { transform: translateY(0)    rotate(var(--base-tilt, 0deg)); }
          100% { transform: translateY(7px)  rotate(calc(var(--base-tilt, 0deg) + 1.1deg)); }
        }
        /* 2026-12-03 — 예전 선택자(.hero-card-bob 하나)는 위 .hero-stream-wrapper.is-animated .hero-card-bob보다
           우선순위가 낮아 「동작 줄이기」를 켠 사람에게도 포스터가 계속 흐르고 출렁였다. 같은 무게로 맞춘다. */
        @media (prefers-reduced-motion: reduce) {
          .hero-stream-wrapper .hero-stream-track,
          .hero-stream-wrapper.is-animated .hero-stream-track,
          .hero-stream-wrapper .hero-card-bob,
          .hero-stream-wrapper.is-animated .hero-card-bob,
          .hero-stream-wrapper.is-touch-scroll .hero-card-bob,
          .hero-stream-wrapper.is-single .hero-card-bob { animation: none; }
        }
      `}</style>
    </div>
  );
}
