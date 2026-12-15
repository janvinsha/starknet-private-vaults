import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon for iOS, which does not use SVG favicons. Same mark as app/icon.svg; iOS rounds the corners. */
export default function AppleIcon() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", background: "#17181a" }}>
      <svg width="180" height="180" viewBox="0 0 32 32">
        <rect x="7" y="7" width="12" height="12" fill="none" stroke="#ffffff" strokeWidth="2" />
        <rect x="13" y="13" width="12" height="12" fill="#4aa37f" />
      </svg>
    </div>,
    size,
  );
}
