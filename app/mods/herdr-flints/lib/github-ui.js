import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { GH } from "./github.js";
import { RADIUS } from "./theme.js";

export function icon(name, size = 14, color = GH.fgMuted) {
  return svg(`mods/herdr-flints/icons/${name}.svg`).size(size).text_color(color);
}

export function avatar(login, size = 24) {
  const name = String(login || "ghost");
  const initial = (name.trim()[0] || "?").toUpperCase();
  return h_flex()
    .w(size)
    .h(size)
    .rounded(RADIUS.pill)
    .bg(GH.timelineBadgeBg)
    .border_1()
    .border_color(GH.borderDefault)
    .items_center()
    .justify_center()
    .flex_none()
    .child(
      div()
        .text_size(Math.max(10, Math.round(size * 0.42)))
        .font_semibold()
        .text_color(GH.fgMuted)
        .child(initial),
    );
}
