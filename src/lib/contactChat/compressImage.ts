/**
 * 문의 채팅 사진 — 올리기 전에 브라우저에서 줄인다 (2026-12-14).
 *
 * 왜 줄이나
 *   - 폰 사진 원본(3~12MB)을 그대로 올리면 느리고, 보관함 한도(5MB)에 걸린다.
 *   - 캔버스에 다시 그리면 사진 속 위치정보·기기정보(EXIF)가 따라오지 않는다 — 문의자 개인정보 보호.
 * 긴 변을 CHAT_PHOTO_MAX_EDGE(2000px)로, JPEG로 다시 저장한다. 투명 배경(PNG)은 흰 바탕으로 깐다.
 * 회전: 요즘 브라우저는 <img>를 그릴 때 EXIF 방향을 이미 반영한다(Chrome 81·Safari 13.1 이상).
 */
import { CHAT_PHOTO_MAX_EDGE, CHAT_PHOTO_SOURCE_MAX_BYTES } from "@/lib/contactChat/shared";

const OUTPUT_MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

export class PhotoError extends Error {}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new PhotoError("사진을 열지 못했어요. jpg·png·webp 사진으로 다시 골라 주세요."));
    };
    img.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

export async function compressPhoto(file: File): Promise<Blob> {
  if (!ACCEPTED.includes(file.type)) {
    throw new PhotoError("jpg·png·webp 사진만 보낼 수 있어요.");
  }
  if (file.size > CHAT_PHOTO_SOURCE_MAX_BYTES) {
    throw new PhotoError("사진이 너무 커요(25MB 초과). 다른 사진으로 골라 주세요.");
  }
  const img = await loadImage(file);
  const scale = Math.min(1, CHAT_PHOTO_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoError("이 브라우저에서는 사진을 준비하지 못했어요.");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  for (const q of [0.85, 0.72, 0.6]) {
    const blob = await toBlob(canvas, q);
    if (blob && blob.size <= OUTPUT_MAX_BYTES) return blob;
  }
  throw new PhotoError("사진을 줄이지 못했어요. 다른 사진으로 골라 주세요.");
}
