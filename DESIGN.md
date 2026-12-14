---
name: FTC Scouting Project
description: A bilingual mission-control interface for fast, reliable FTC scouting.
colors:
  canvas: "#eef2f7"
  panel: "#ffffff"
  surface-subtle: "#f4f7fb"
  input: "#f8fafc"
  ink: "#132238"
  label: "#263b55"
  muted: "#5e7189"
  faint: "#7e8da0"
  primary: "#2363d1"
  primary-active: "#194fae"
  primary-contrast: "#ffffff"
  primary-soft: "#e9f1ff"
  mission-navy: "#10243e"
  technical-cyan: "#59d2e6"
  status-accent: "#168fb1"
  danger: "#b53d4c"
  warning: "#986816"
  success: "#26734d"
  info: "#356a9e"
  alliance-red: "#a93d49"
  alliance-blue: "#245fbd"
  disabled: "#e8edf3"
  border: "#d8e0ea"
  border-strong: "#bdc9d8"
  dark-canvas: "#09121e"
  dark-panel: "#111d2c"
  dark-surface-subtle: "#172638"
  dark-input: "#132235"
  dark-ink: "#eef5fd"
  dark-label: "#d2dfec"
  dark-muted: "#9eb0c4"
  dark-faint: "#8295aa"
  dark-primary: "#6b9cff"
  dark-primary-active: "#83abff"
  dark-primary-contrast: "#07111f"
  dark-primary-soft: "#1a3356"
  dark-mission-navy: "#0b1828"
  dark-technical-cyan: "#63d7e9"
  dark-status-accent: "#4ec3d8"
  dark-danger: "#ff8b98"
  dark-warning: "#e9bd67"
  dark-success: "#73d0a1"
  dark-info: "#8dbce8"
  dark-alliance-red: "#ae414d"
  dark-alliance-blue: "#2d64be"
  dark-disabled: "#182536"
  dark-border: "#293b50"
  dark-border-strong: "#3b5068"
typography:
  display:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(38px * var(--font-scale))"
    fontWeight: 780
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(28px * var(--font-scale))"
    fontWeight: 770
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(23px * var(--font-scale))"
    fontWeight: 730
    lineHeight: 1.35
  body:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(18px * var(--font-scale))"
    fontWeight: 400
    lineHeight: 1.5
  field:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(24px * var(--font-scale))"
    fontWeight: 400
    lineHeight: 1.35
  compact:
    fontFamily: "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
    fontSize: "calc(16px * var(--font-scale))"
    fontWeight: 400
    lineHeight: 1.4
rounded:
  compact: "8px"
  control: "10px"
  panel: "14px"
  pill: "999px"
spacing:
  xs: "8px"
  sm: "10px"
  md: "14px"
  lg: "18px"
  xl: "22px"
  xxl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-contrast}"
    rounded: "{rounded.control}"
    padding: "14px 22px"
    height: "56px"
  button-primary-active:
    backgroundColor: "{colors.primary-active}"
    textColor: "{colors.primary-contrast}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "22px"
  input:
    backgroundColor: "{colors.input}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "13px 15px"
    height: "52px"
  chip:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: "9px 14px"
  chip-active:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.pill}"
  counter-action:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    rounded: "{rounded.control}"
    height: "52px"
---

# FTC Scouting design

- Use the theme tokens in `src/app.scss` for surfaces, text, borders, and interaction states. Native input backgrounds and text must work in both themes.
- Preserve the user's font scale. Allow long English and Chinese labels to wrap, and keep primary touch targets at least 44 CSS pixels tall.
- Keep the sticky header inside the phone's safe area. Use concise labels and show help where someone needs it to complete a task.
- Group observations by team or match. Keep individual records collapsed until a scout wants to compare details.
- Pair status colors with text. Use red and blue for alliances and show draft, queued, and synced states distinctly.
