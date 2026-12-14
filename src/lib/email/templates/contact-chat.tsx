/**
 * 문의 채팅 알림 메일 2종 — 2026-12-14 신설.
 *   ContactChatAdminEmail : 문의자가 메시지를 보냈을 때 → 운영자에게 (즉시, 같은 대화는 5분에 한 통)
 *   ContactChatReplyEmail : 운영자가 답했을 때 → 문의자에게 (대화로 돌아가는 링크)
 * 디자인 토큰은 reservation-confirmed.tsx와 같다. 발신 명의는 사유유사(send.ts).
 */
import { Html, Head, Preview, Body, Container, Section, Text, Heading, Link } from "../components";
import { EmailFooter } from "./footer";
import { safeGreetingName } from "../greeting";

const FONT_FAMILY = "'Spoqa Han Sans Neo', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', sans-serif";

const BODY = { backgroundColor: "#F0EEE9", fontFamily: FONT_FAMILY, margin: 0, padding: "32px 0" } as const;
const CONTAINER = {
  backgroundColor: "#FFFFFF",
  maxWidth: "560px",
  margin: "0 auto",
  padding: "48px 40px",
  border: "1px solid #EDE6D5",
} as const;
const GREETING = { fontFamily: FONT_FAMILY, fontSize: "18px", fontWeight: 600, color: "#4A3B33", margin: "0 0 24px" } as const;
const PARAGRAPH = { fontFamily: FONT_FAMILY, fontSize: "15px", lineHeight: "1.9", color: "#4A3B33", margin: "0 0 16px" } as const;
const QUOTE_BOX = {
  backgroundColor: "#E6E1D6",
  padding: "20px 24px",
  margin: "24px 0",
  fontFamily: FONT_FAMILY,
} as const;
const QUOTE_LABEL = { fontSize: "12px", color: "#5A4A3E", margin: "0 0 8px", letterSpacing: "0.04em" } as const;
const QUOTE_TEXT = { fontSize: "15px", lineHeight: "1.8", color: "#2B211C", margin: 0, whiteSpace: "pre-wrap" as const } as const;
const SIGNOFF = { ...PARAGRAPH, marginTop: "32px", color: "#5A4A3E" } as const;

/** 메일에 싣는 본문은 앞부분만 — 전체는 대화창에서 본다. */
function excerpt(body: string, max = 300): string {
  const t = body.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

type AdminProps = {
  name: string;
  email: string;
  category: string;
  isMember: boolean;
  body: string;
  photoCount: number;
  link: string;
};

export function ContactChatAdminEmail({ name, email, category, isMember, body, photoCount, link }: AdminProps) {
  const text = excerpt(body);
  return (
    <Html lang="ko">
      <Head />
      <Preview>{`[${category}] ${name}님 — ${text || `사진 ${photoCount}장`}`}</Preview>
      <Body style={BODY}>
        <Container style={CONTAINER}>
          <Heading as="h1" style={GREETING}>새 문의 메시지가 왔습니다</Heading>
          <Text style={PARAGRAPH}>
            {name}님({isMember ? "회원" : "비회원"} · {email}) · 문의 유형 「{category}」
          </Text>
          <Section style={QUOTE_BOX}>
            <Text style={QUOTE_LABEL}>
              메시지{photoCount > 0 ? ` · 사진 ${photoCount}장` : ""}
            </Text>
            <Text style={QUOTE_TEXT}>{text || "(사진만 보냈습니다)"}</Text>
          </Section>
          <Text style={PARAGRAPH}>
            <Link href={link} style={{ color: "#0B5563" }}>
              관리자 화면에서 대화 열기
            </Link>
          </Text>
          <Text style={{ ...PARAGRAPH, fontSize: "13px", color: "#5A4A3E" }}>
            같은 대화에서 5분 안에 이어 온 메시지는 따로 알리지 않습니다. 대화창에서 함께 확인해 주세요.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

type ReceiptProps = { name?: string | null; category: string; link: string };

/** 첫 메시지를 보냈을 때 → 문의자에게. 비회원이 브라우저를 닫아도 이 링크로 대화에 돌아온다. */
export function ContactChatReceiptEmail({ name, category, link }: ReceiptProps) {
  const trimmedName = safeGreetingName(name);
  const greeting = trimmedName ? `${trimmedName}님, 안녕하세요.` : "안녕하세요.";
  return (
    <Html lang="ko">
      <Head />
      <Preview>{`「${category}」 문의가 접수되었습니다`}</Preview>
      <Body style={BODY}>
        <Container style={CONTAINER}>
          <Heading as="h1" style={GREETING}>{greeting}</Heading>
          <Text style={PARAGRAPH}>
            사유유사입니다. 남겨 주신 「{category}」 문의를 잘 받았습니다.
            영업일 기준 3일 안에 운영자가 직접 답을 드리고, 답이 오면 메일로 다시 알려 드립니다.
          </Text>
          <Text style={PARAGRAPH}>
            다른 기기에서 이어서 보시거나 덧붙이실 것이 있으면{" "}
            <Link href={link} style={{ color: "#0B5563" }}>
              대화창
            </Link>
            을 열어 주세요. 이 링크는 이 대화에만 열리는 주소이니 다른 분께 전달하지 말아 주세요.
          </Text>
          <Text style={SIGNOFF}>무대에서 뵙기를 바라며,</Text>
          <EmailFooter />
        </Container>
      </Body>
    </Html>
  );
}

type ReplyProps = {
  name?: string | null;
  category: string;
  body: string;
  photoCount: number;
  link: string;
};

export function ContactChatReplyEmail({ name, category, body, photoCount, link }: ReplyProps) {
  const trimmedName = safeGreetingName(name);
  const greeting = trimmedName ? `${trimmedName}님, 안녕하세요.` : "안녕하세요.";
  const text = excerpt(body);
  return (
    <Html lang="ko">
      <Head />
      <Preview>{`남겨 주신 「${category}」 문의에 답변이 도착했습니다`}</Preview>
      <Body style={BODY}>
        <Container style={CONTAINER}>
          <Heading as="h1" style={GREETING}>{greeting}</Heading>
          <Text style={PARAGRAPH}>
            사유유사입니다. 남겨 주신 「{category}」 문의에 답변을 드렸습니다.
          </Text>
          <Section style={QUOTE_BOX}>
            <Text style={QUOTE_LABEL}>
              답변{photoCount > 0 ? ` · 사진 ${photoCount}장` : ""}
            </Text>
            <Text style={QUOTE_TEXT}>{text || "(사진을 보내 드렸습니다)"}</Text>
          </Section>
          <Text style={PARAGRAPH}>
            이어서 말씀하실 것이 있으면{" "}
            <Link href={link} style={{ color: "#0B5563" }}>
              대화창
            </Link>
            에서 남겨 주세요. 이 링크는 이 대화에만 열리는 주소이니 다른 분께 전달하지 말아 주세요.
          </Text>
          <Text style={SIGNOFF}>무대에서 뵙기를 바라며,</Text>
          <EmailFooter />
        </Container>
      </Body>
    </Html>
  );
}
