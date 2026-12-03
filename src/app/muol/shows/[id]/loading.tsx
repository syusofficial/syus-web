/**
 * 공연 상세 — 누르는 즉시 보여 줄 뼈대 화면.
 *
 * 2026-12-03 사장님: 포스터·공연명을 누르면 3초쯤 멈춘 듯하다가 상세로 넘어갔다.
 * 원인 — 이 동적 주소에는 loading.tsx가 없었다. 루트 app/loading.tsx는 루트 레이아웃 바로 밑(무대올림 세그먼트 바깥)이라
 * 무대올림 안에서 옮겨 다닐 때는 걸리지 않는다. 그래서 Next는 상세 페이지를 미리 받지 못했고(동적 주소는 loading.tsx가
 * 있어야 그 뼈대까지 미리 받는다 — node_modules/next/dist/docs/01-app/01-getting-started/04-linking-and-navigating.md
 * 「Dynamic routes without loading.tsx」), 누른 뒤 서버가 공연·별점·추천·후기를 다 조회할 때까지(라이브 실측 3.7~4.2초)
 * 이전 화면에 그대로 머물렀다.
 * 이 파일이 있으면 링크가 화면에 들어올 때 이 뼈대를 미리 받아 두고, 누르는 순간 바로 바꿔 끼운 뒤 내용이 오면 채운다.
 *
 * 모양은 page.tsx와 같은 자리·같은 크기로 둔다(내용이 들어올 때 화면이 덜컥이지 않게).
 */
export default function ShowDetailLoading() {
  const bar = (w: string, h: string, extra?: React.CSSProperties): React.CSSProperties => ({
    width: w,
    height: h,
    backgroundColor: "#E6E1D6",
    ...extra,
  });

  return (
    <div
      className="pt-24 md:pt-36 min-h-screen"
      style={{ backgroundColor: "#F0EEE9" }}
      aria-busy="true"
      aria-live="polite"
    >
      <p className="sr-only">공연 정보를 불러오는 중입니다.</p>

      {/* Back 자리 */}
      <div className="px-6 md:px-12 lg:px-20 py-8 max-w-7xl mx-auto">
        <span
          className="text-xs tracking-[0.2em] uppercase"
          style={{ fontFamily: "var(--font-inter)", color: "#5A4A3E" }}
        >
          ← 공연 목록으로
        </span>
      </div>

      <div className="px-6 md:px-12 lg:px-20 pb-24 max-w-7xl mx-auto show-skeleton">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-12 lg:gap-20 items-start">
          {/* 포스터 자리 — 3:4 */}
          <div className="relative w-full max-w-sm mx-auto md:max-w-none">
            <div className="aspect-[3/4] show-skeleton-pulse" style={{ backgroundColor: "#E6E1D6" }} />
          </div>

          {/* 정보 자리 */}
          <div className="space-y-8">
            <div className="space-y-3">
              <div className="show-skeleton-pulse" style={bar("80%", "2.6rem")} />
              <div className="show-skeleton-pulse" style={bar("45%", "1rem")} />
            </div>
            <div className="flex gap-2">
              <div className="show-skeleton-pulse" style={bar("3.5rem", "1.6rem")} />
              <div className="show-skeleton-pulse" style={bar("3.5rem", "1.6rem")} />
            </div>
            <div className="p-6 space-y-4 show-skeleton-pulse" style={{ backgroundColor: "#E6E1D6" }}>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="grid grid-cols-[88px_1fr] gap-2">
                  <div style={bar("2.5rem", "0.8rem", { backgroundColor: "#D9D3C4" })} />
                  <div style={bar(i % 2 ? "55%" : "75%", "0.9rem", { backgroundColor: "#D9D3C4" })} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .show-skeleton-pulse { animation: show-skeleton-breath 1.4s ease-in-out infinite; }
        @keyframes show-skeleton-breath {
          0%, 100% { opacity: 0.55; }
          50%      { opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          .show-skeleton-pulse { animation: none; }
        }
      `}</style>
    </div>
  );
}
