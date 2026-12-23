import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon for iOS, which does not use SVG favicons. Same mark as app/icon.svg; iOS rounds the corners. */
export default function AppleIcon() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", background: "#161616" }}>
      <svg width="180" height="180" viewBox="0 0 32 32">
        <path d="M16 7a9 9 0 0 0 0 18z" fill="#ffffff" />
        <path d="M17.25 7.09a9 9 0 0 1 0 17.82z" fill="#8577ff" />
      </svg>
    </div>,
    size,
  );
}
