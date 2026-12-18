import { svg } from "gpui-kit";
import { theme } from "herdr";
import { tokens } from "./theme.js";

export function icon(name, size = 14, color = tokens(theme()).muted) {
  return svg(`mods/herdr-flints/icons/${name}.svg`).size(size).text_color(color);
}
