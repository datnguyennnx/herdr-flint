import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, props, appHome, exec, run, closeOverlay } from "herdr";

const INSTALL_HINT = "install with: run ./install.sh";

function helperPath() {
  return `${appHome()}/mods/herdr-flints/bin/herdr-flints`;
}

function reason(err) {
  return err && err.message ? err.message : String(err);
}

export default class FlintsPanel extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.state = { status: "loading", data: null, error: null };
    this.load(cx);
  }

  async load(cx) {
    this.state = { status: "loading", data: null, error: null };
    cx.notify();
    try {
      const res = await exec(helperPath(), ["status", "--json"], { timeout: 5000 });
      if (res.code !== 0) {
        throw new Error(`helper exited ${res.code}: ${res.stderr.trim()}`);
      }
      this.state = { status: "ready", data: JSON.parse(res.stdout), error: null };
    } catch (err) {
      this.state = { status: "error", data: null, error: `${reason(err)} — ${INSTALL_HINT}` };
    }
    cx.notify();
  }

  openPanel(cx) {
    try {
      run("pane.split", { direction: "right", mod: "herdr-flints", props: {} });
    } catch (err) {
      this.state = { ...this.state, status: "error", error: reason(err) };
      cx.notify();
    }
  }

  statusLine(t) {
    const { status, data, error } = this.state;
    if (status === "loading") return { text: "contacting helper…", color: t.dim };
    if (status === "error") return { text: `error: ${error}`, color: t.foreground };
    return { text: `helper ${data.version} · ${data.cwd}`, color: t.dim };
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const status = this.statusLine(t);

    const button = (label, onClick) =>
      div()
        .px(10)
        .py(5)
        .rounded(6)
        .bg(t.background)
        .text_color(t.foreground)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(onClick)
        .child(label);

    const row = h_flex()
      .items_center()
      .gap(8)
      .child(button("Open side panel", () => this.openPanel(cx)))
      .child(button("Refresh", () => this.load(cx)));

    if (p.overlay) {
      row.child(button("Esc", () => closeOverlay(p.overlay)));
    }

    return v_flex()
      .id("flints")
      .track_focus(this.handle)
      .size_full()
      .p(16)
      .gap(12)
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e) => {
        // Esc inside a dialog should close the overlay, not bubble to the app.
        if (e.key === "escape" && p.overlay) closeOverlay(p.overlay);
      })
      .child(
        h_flex()
          .items_center()
          .gap(8)
          .child(div().text_size(15).font_semibold().child("Flints"))
          .child(div().text_color(t.dim).child("Rust helper")),
      )
      .child(div().text_color(status.color).child(status.text))
      .child(div().text_color(t.dim).child(`pane: ${p.pane ?? "overlay"}`))
      .child(row);
  }
}
