// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { applyPortalTheme } from "../lib/dom";
import { createGrid } from "../index";
afterEach(() => document.body.replaceChildren());

describe("grid-scoped portal tokens", () => {
  it("updates an open filter on grid theme changes without remounting or affecting another grid", () => {
    const stylesheet = document.body.appendChild(document.createElement("style"));
    stylesheet.textContent = `.mach-root { --mach-primary: blue; } .mach-theme-dark { --mach-primary: white; }`;
    const first = document.body.appendChild(document.createElement("div"));
    const second = document.body.appendChild(document.createElement("div"));
    const columns = [{ field: "name", filter: "text" as const }];
    const api = createGrid(first, { columnDefs: columns });
    const other = createGrid(second, { columnDefs: columns });
    try {
      first.querySelector<HTMLButtonElement>(".mach-filter-btn")!.click();
      second.querySelector<HTMLButtonElement>(".mach-filter-btn")!.click();
      const [panel, otherPanel] = document.querySelectorAll<HTMLElement>(".mach-filter-panel");
      const input = panel.querySelector<HTMLInputElement>("input")!;
      input.value = "draft";
      api.updateOptions({ theme: "dark" });
      expect(panel.style.getPropertyValue("--mach-primary")).toBe("white");
      expect(otherPanel.style.getPropertyValue("--mach-primary")).toBe("blue");
      expect(panel.querySelector("input")).toBe(input);
      expect(input.value).toBe("draft");
    } finally {
      api.destroy();
      other.destroy();
    }
    expect(document.querySelector(".mach-portal")).toBeNull();
  });

  it("inherits newly introduced mach tokens without copying application variables or unrelated CSS", () => {
    const source = document.body.appendChild(document.createElement("div"));
    const portal = document.body.appendChild(document.createElement("div"));
    source.style.setProperty("--mach-primary", "rgb(1, 2, 3)");
    source.style.setProperty("--mach-future-chart-accent", "  rebeccapurple  ");
    source.style.setProperty("--application-secret-token", "do not inherit");
    source.style.fontFamily = "serif";
    source.style.colorScheme = "dark";
    applyPortalTheme(portal, source);
    expect(portal.classList.contains("mach-portal")).toBe(true);
    expect(portal.style.getPropertyValue("--mach-primary")).toBe("rgb(1, 2, 3)");
    expect(portal.style.getPropertyValue("--mach-future-chart-accent")).toBe("rebeccapurple");
    expect(portal.style.getPropertyValue("--application-secret-token")).toBe("");
    expect(portal.style.fontFamily).toBe("");
    expect(portal.style.colorScheme).toBe("dark");
  });

  it("resolves each portal from its own source and tolerates an absent source", () => {
    const first = document.body.appendChild(document.createElement("div")), second = document.body.appendChild(document.createElement("div"));
    first.style.setProperty("--mach-future-chart-accent", "red"); second.style.setProperty("--mach-future-chart-accent", "green");
    const one = document.createElement("div"), two = document.createElement("div"), none = document.createElement("div");
    applyPortalTheme(one, first); applyPortalTheme(two, second); applyPortalTheme(none, null);
    expect(one.style.getPropertyValue("--mach-future-chart-accent")).toBe("red");
    expect(two.style.getPropertyValue("--mach-future-chart-accent")).toBe("green");
    expect(none.classList.contains("mach-portal")).toBe(true);
  });
});
