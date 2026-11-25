// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BtFlowGlobalViewModal } from "@/components/BtFlowGlobalViewModal.jsx";
import { BT_FLOW_STATUS_COLUMN_ENABLED } from "@/lib/featureFlags.js";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const theme = getUploadTheme(false);

const pinA = { id: "pin-a", lat: 34.07, lng: -118.02 };
const pinB = { id: "pin-b", lat: 34.07, lng: -118.018 };
const pinC = { id: "pin-c", lat: 34.07, lng: -118.016 };
const pins = [pinA, pinB, pinC];

const labels = { "pin-a": "001", "pin-b": "002", "pin-c": "003" };

const corridorPairs = [
  { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
  { a: pinB, b: pinC, key: "pin-b|pin-c", approachA: "east", approachB: "west" },
];

const ALL_SLOTS = ["NL", "NT", "WL", "WT", "EL", "ET", "SL", "ST"];

function slots(overrides) {
  const out = {};
  for (const key of ALL_SLOTS) out[key] = "0";
  return { ...out, ...overrides };
}

const cells = {
  "pin-a": slots({ ET: "100", EL: "200" }),
  "pin-b": slots({ WT: "100", WL: "200", ET: "100", EL: "120" }),
  "pin-c": slots({ WT: "120", WL: "120" }),
};

const nodeSlots = {
  "pin-a": ALL_SLOTS,
  "pin-b": ALL_SLOTS,
  "pin-c": ALL_SLOTS,
};

function renderModal(props = {}) {
  return render(
    <BtFlowGlobalViewModal
      open
      onClose={() => {}}
      pins={pins}
      labels={labels}
      cells={cells}
      nodeSlots={nodeSlots}
      corridorPairs={corridorPairs}
      projectId="P-1"
      theme={theme}
      d={false}
      {...props}
    />,
  );
}

function blockInput(code) {
  return screen.getByRole("textbox", { name: `Location on this block, Loc ${code}` });
}

function chipForPair(labelOrFn) {
  return [...document.querySelectorAll("[data-link-chips]")].find((el) => {
    const text = `${el.textContent || ""} ${el.getAttribute("aria-label") || ""}`;
    return typeof labelOrFn === "function" ? labelOrFn(text) : text.includes(labelOrFn);
  });
}

function pairChipText(left, right) {
  return (text) => (
    text.includes(`Loc ${left} ↔ Loc ${right}`) || text.includes(`Loc ${right} ↔ Loc ${left}`)
  );
}

function removeConnection(labelOrFn) {
  const chip = chipForPair(labelOrFn);
  expect(chip).toBeTruthy();
  fireEvent.contextMenu(chip);
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
}

afterEach(() => {
  cleanup();
});

describe("BtFlowGlobalViewModal", () => {
  it("renders nothing while closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("region", { name: "Global View" })).toBeNull();
  });

  it("shows every location block with its connection percentages", () => {
    renderModal();
    expect(screen.getByRole("region", { name: "Global View" })).toBeTruthy();
    expect(screen.queryByText("Good — counts match")).toBeNull();
    expect(screen.queryByText("Needs review")).toBeNull();
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.getByRole("tab", { name: /^Data \(\d+\)$/ })).toBeTruthy();
    } else {
      expect(screen.queryByText(/needing review/)).toBeNull();
      expect(screen.getByRole("tab", { name: "Data" })).toBeTruthy();
    }
    expect(blockInput("001").value).toBe("001");
    expect(blockInput("002").value).toBe("002");
    expect(blockInput("003").value).toBe("003");
    // 100 vs 100 on the shared EB legs of Loc 001 and Loc 002.
    expect(screen.getAllByText("0% | 0 | 0%").length).toBeGreaterThan(0);
    // 100 vs 120 on the shared EB legs of Loc 002 and Loc 003.
    expect(screen.getAllByText("20% | +20 | -17%").length).toBeGreaterThan(0);
    expect(screen.getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
    expect(screen.getByText("Loc 002 ↔ Loc 003")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit mode" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Iterate" })).toBeNull();
    fireEvent.click(chipForPair("Loc 001 ↔ Loc 002"));
    expect(screen.getByRole("region", { name: "Iterate" })).toBeTruthy();
    removeConnection("Loc 001 ↔ Loc 002");
    expect(screen.queryByText("Loc 001 ↔ Loc 002")).toBeNull();
    expect(screen.getByText("Loc 002 ↔ Loc 003")).toBeTruthy();
    // Side padding lives on a wrapper, not the grid, so chip pixels stay in the gutter.
    const grid = screen.getByTestId("global-view-sheet").querySelector(".relative.grid");
    expect(grid.style.paddingLeft).toBe("");
    expect(grid.style.paddingRight).toBe("");
  });

  it("uses a blue location block on a light background and a white one on dark", () => {
    const { unmount } = renderModal();
    const lightCode = blockInput("001");
    expect(lightCode.className).toContain("text-white");
    expect(lightCode.parentElement.className).toContain("bg-[#0B0B45]");
    const lightValue = screen.getAllByLabelText(/Loc 001 slot /)[0];
    expect(lightValue.className).toContain("text-[#0B0B45]");
    unmount();

    renderModal({ d: true, theme: getUploadTheme(true) });
    const darkCode = blockInput("001");
    expect(darkCode.className).toContain("text-[#0b1730]");
    expect(darkCode.parentElement.className).toContain("bg-white");
    const darkValue = screen.getAllByLabelText(/Loc 001 slot /)[0];
    expect(darkValue.className).toContain("text-white");
  });

  it("draws each connection clearer than a hairline without covering the gap", () => {
    renderModal();
    const lines = [...screen.getByTestId("global-view-sheet").querySelectorAll("line")];
    expect(lines.length).toBeGreaterThanOrEqual(4);
    const widths = lines.map((node) => Number(node.getAttribute("stroke-width")));
    expect(Math.min(...widths)).toBeGreaterThan(1.25);
    expect(lines.every((node) => node.getAttribute("stroke-opacity") == null)).toBe(true);
    const first = lines[0];
    const second = lines[1];
    expect(first.getAttribute("x1")).toBe(second.getAttribute("x1"));
    expect(first.getAttribute("y1")).toBe(second.getAttribute("y1"));
    expect(first.getAttribute("x2")).toBe(second.getAttribute("x2"));
    expect(first.getAttribute("y2")).toBe(second.getAttribute("y2"));
  });

  it("keeps percentage chips above the connection line", () => {
    renderModal({ d: true, theme: getUploadTheme(true) });
    const chips = [...document.querySelectorAll("[data-link-chips]")];
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.every((node) => node.className.includes("bg-[#0e1829]"))).toBe(true);
    expect(chips[0].parentElement.parentElement.className).toContain("z-30");
    const svg = screen.getByTestId("global-view-sheet").querySelector("svg");
    expect(svg.getAttribute("class")).toContain("z-0");
    expect(screen.getAllByText("0% | 0 | 0%").length).toBeGreaterThan(0);
    const lines = [...screen.getByTestId("global-view-sheet").querySelectorAll("line, polyline")];
    expect(lines.length).toBeGreaterThan(0);
  });

  it("does not put Edit data on the Schematic and Data tabs", () => {
    renderModal({
      editActions: <button type="button">Edit data</button>,
    });
    expect(screen.getByRole("tablist", { name: "Global View parts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit data/ })).toBeNull();
  });

  it("opens on the schematic tab and keeps the data tables out of it", () => {
    renderModal();
    expect(screen.getByRole("tab", { name: "Schematic" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
  });

  it("searches a location on the schematic and highlights the match", () => {
    renderModal();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search location" }), { target: { value: "002" } });
    const matches = document.querySelectorAll("[data-loc-match]");
    expect(matches.length).toBe(3);
    const on = [...matches].filter((node) => node.getAttribute("data-loc-match") === "true");
    const off = [...matches].filter((node) => node.getAttribute("data-loc-match") === "false");
    expect(on).toHaveLength(1);
    expect(off).toHaveLength(2);
    expect(on[0].textContent).toContain("002");
  });

  it("zooms the schematic onto the location number typed in search", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
    try {
      renderModal();
      const level = () => parseInt(screen.getByLabelText("Zoom level").textContent, 10);
      const fit = screen.getByRole("button", { name: "Fit" });
      const start = level();
      expect(fit.disabled).toBe(true);

      fireEvent.change(screen.getByRole("searchbox", { name: "Search location" }), { target: { value: "0" } });
      expect(level()).toBe(start);
      expect(fit.disabled).toBe(true);

      const before = screen.getByTestId("global-view-sheet").style.transform;
      fireEvent.change(screen.getByRole("searchbox", { name: "Search location" }), { target: { value: "2" } });
      expect(level()).toBeGreaterThan(start);
      expect(level()).toBeLessThanOrEqual(120);
      expect(fit.disabled).toBe(false);
      expect(screen.getByTestId("global-view-sheet").style.transform).not.toBe(before);
      const on = [...document.querySelectorAll("[data-loc-match]")].filter(
        (node) => node.getAttribute("data-loc-match") === "true",
      );
      expect(on).toHaveLength(1);
      expect(on[0].textContent).toContain("002");
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("clears the search highlight on Enter and keeps the location in view", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
    try {
      renderModal();
      const search = screen.getByRole("searchbox", { name: "Search location" });
      const level = () => parseInt(screen.getByLabelText("Zoom level").textContent, 10);
      fireEvent.change(search, { target: { value: "002" } });
      const zoomed = level();
      const framed = screen.getByTestId("global-view-sheet").style.transform;
      expect(document.querySelector("[data-loc-match='true']").className).toContain("ring-amber-400");

      fireEvent.keyDown(search, { key: "Enter" });

      expect(search.value).toBe("");
      expect(document.querySelector(".ring-amber-400")).toBeNull();
      expect(document.querySelector(".opacity-25")).toBeNull();
      expect(level()).toBe(zoomed);
      expect(screen.getByTestId("global-view-sheet").style.transform).toBe(framed);
      expect(screen.getByRole("button", { name: "Fit" }).disabled).toBe(false);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("leaves an ambiguous search highlighted when Enter cannot pick one location", () => {
    renderModal();
    const search = screen.getByRole("searchbox", { name: "Search location" });
    fireEvent.change(search, { target: { value: "00" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(search.value).toBe("00");
    expect(document.querySelectorAll("[data-loc-match='true']").length).toBeGreaterThan(1);
  });

  it.each([[false, "bg-sky-100"], [true, "bg-sky-500/20"]])(
    "paints Show intervals light blue (dark mode %s)",
    (dark, fill) => {
      const file = {
        intervals: ["9/12/2024 7:00"],
        movements: ["ET", "WT"],
        series: { ET: { values: [100] }, WT: { values: [100] } },
      };
      renderModal({ d: dark, pinFileMap: { "pin-a": file, "pin-b": file, "pin-c": file } });
      fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
      const button = screen.getByRole("button", { name: "Show intervals" });
      expect(button.className).toContain(fill);
      expect(button.className).toContain("border-sky-");
      fireEvent.click(button);
      expect(screen.getByRole("button", { name: "Hide intervals" }).className).toContain("border-sky-");
    },
  );

  it("flags the connection whose counts do not match on the data tab", () => {
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    expect(screen.getAllByText("Loc 001 ↔ Loc 002").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Loc 002 ↔ Loc 003").length).toBeGreaterThan(0);
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.getAllByText("Needs review (1)").length).toBeGreaterThan(0);
    } else {
      expect(screen.queryByText(/Needs review/)).toBeNull();
    }
    // Iterate-panel shape with a Status flag instead of the percentages.
    expect(screen.getAllByRole("columnheader", { name: "Dif" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("columnheader", { name: "Time" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("columnheader", { name: "Loc 001 EB" }).length).toBeGreaterThan(0);
    // Both legs read the same eastbound flow, so both columns show EB.
    expect(screen.getAllByRole("columnheader", { name: "Loc 002 EB" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("columnheader", { name: "Loc 001 WB" })).toBeNull();
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.getAllByRole("columnheader", { name: "Status" }).length).toBeGreaterThan(0);
      expect(screen.getAllByText("Review").length).toBeGreaterThan(0);
    } else {
      expect(screen.queryByRole("columnheader", { name: "Status" })).toBeNull();
      expect(screen.queryByText("Review")).toBeNull();
    }
    expect(screen.queryByRole("columnheader", { name: "Δ%" })).toBeNull();
    // EB on both legs is a fit, so there is no notice yet.
    expect(screen.queryByText(/have no direct connection/)).toBeNull();
    const loc001 = screen.getAllByRole("group", { name: "Direction for Loc 001" })[0];
    const loc002Cards = screen.getAllByRole("group", { name: "Direction for Loc 002" });
    const loc002 = loc002Cards[0];
    const loc002OtherCard = loc002Cards[1];
    fireEvent.click(within(loc001).getByRole("button", { name: "NB" }));
    expect(within(loc001).getByRole("button", { name: "NB" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(loc002).getByRole("button", { name: "EB" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByRole("columnheader", { name: "Loc 001 NB" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("columnheader", { name: "Loc 001 WB" })).toBeNull();
    expect(screen.getAllByRole("columnheader", { name: "Loc 002 EB" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Loc 001 and Loc 002 have no direct connection.")).toBeTruthy();
    fireEvent.click(within(loc002).getByRole("button", { name: "NB" }));
    expect(within(loc002).getByRole("button", { name: "NB" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(loc002OtherCard).getByRole("button", { name: "EB" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("follows the iterate panel bound choices", () => {
    const cars = {
      intervals: ["9/12/2024 7:00"],
      movements: ["ET", "NT"],
      series: { ET: { values: [10] }, NT: { values: [10] } },
    };
    const allTypes = {
      intervals: ["9/12/2024 7:00"],
      movements: ["ET", "NT", "ST", "WT"],
      series: {
        ET: { values: [10] },
        NT: { values: [10] },
        ST: { values: [8] },
        WT: { values: [4] },
      },
    };
    renderModal({
      pins: [pinA, pinB, pinC],
      pinFileMap: { "pin-a": cars, "pin-b": cars, "pin-c": cars },
      pinGeometryFileMap: { "pin-a": allTypes, "pin-b": cars, "pin-c": cars },
      boundByPinId: { "pin-a": "SB", "pin-b": "EB" },
    });
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    const loc001 = screen.getByRole("group", { name: "Direction for Loc 001" });
    const loc002Cards = screen.getAllByRole("group", { name: "Direction for Loc 002" });
    for (const name of ["NB", "SB", "EB", "WB"]) {
      expect(within(loc001).getByRole("button", { name })).toBeTruthy();
      expect(within(loc002Cards[0]).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(loc001).getByRole("button", { name: "SB" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(loc002Cards[0]).getByRole("button", { name: "EB" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("columnheader", { name: "Loc 001 SB" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader", { name: "Loc 002 EB" }).length).toBeGreaterThan(0);
    expect(screen.getByText("Loc 001 and Loc 002 have no direct connection.")).toBeTruthy();
    fireEvent.click(within(loc002Cards[0]).getByRole("button", { name: "NB" }));
    expect(within(loc002Cards[0]).getByRole("button", { name: "NB" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(loc002Cards[1]).getByRole("button", { name: "EB" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("filters the data tab by status and by location", () => {
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "review" } });
      expect(screen.queryByText("Loc 001 ↔ Loc 002")).toBeNull();
      expect(screen.getAllByText("Loc 002 ↔ Loc 003").length).toBeGreaterThan(0);
      fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "all" } });
    } else {
      expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    }
    fireEvent.change(screen.getByRole("searchbox", { name: "Search location" }), { target: { value: "001" } });
    expect(screen.getAllByText("Loc 001 ↔ Loc 002").length).toBeGreaterThan(0);
    expect(screen.queryByText("Loc 002 ↔ Loc 003")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show intervals" })).toBeNull();
  });

  it("swaps the location on a block and recomputes the percentages", () => {
    renderModal();
    const input = blockInput("001");
    fireEvent.change(input, { target: { value: "003" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    // Loc 003 now sits on the first block and Loc 001 moved to where 003 was.
    expect(blockInput("003")).toBeTruthy();
    // The corridor now compares Loc 003 (no eastbound volume) against Loc 002.
    expect(screen.getAllByText("100% | +100 | -100%").length).toBeGreaterThan(0);
    expect(screen.queryByText("0% | 0 | 0%")).toBeNull();
  });

  it("carries the correction into the data tab", () => {
    renderModal();
    const input = blockInput("001");
    fireEvent.change(input, { target: { value: "003" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    expect(screen.getAllByText("Loc 002 ↔ Loc 001").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Loc 003 ↔ Loc 002").length).toBeGreaterThan(0);
  });

  it("ignores an unknown loc code", () => {
    renderModal();
    const input = blockInput("001");
    fireEvent.change(input, { target: { value: "999" } });
    fireEvent.blur(input);
    expect(blockInput("001").value).toBe("001");
  });

  it("drops the typed code on Escape", () => {
    renderModal();
    const input = blockInput("001");
    fireEvent.change(input, { target: { value: "003" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(blockInput("001").value).toBe("001");
  });

  it("fills the canvas instead of sitting in a modal", () => {
    renderModal();
    const region = screen.getByRole("region", { name: "Global View" });
    expect(region.className).toContain("h-full");
    expect(region.className).toContain("w-full");
    expect(region.className).not.toContain("inset-0");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Expand" })).toBeNull();
  });

  it("has no minimize or close chrome because it is a fitted canvas view", () => {
    renderModal();
    expect(screen.queryByRole("button", { name: "Minimize Global View" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Restore Global View" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close Global View" })).toBeNull();
    expect(screen.getByTestId("global-view-viewport")).toBeTruthy();
  });

  it("zooms the schematic in and out and fits it back", () => {
    renderModal();
    const zoomBar = screen.getByTestId("global-view-zoom");
    const viewport = screen.getByTestId("global-view-viewport");
    expect(viewport.contains(zoomBar)).toBe(false);
    const level = () => screen.getByLabelText("Zoom level").textContent;
    const fitButton = screen.getByRole("button", { name: "Fit" });
    expect(fitButton.disabled).toBe(true);
    const start = parseInt(level(), 10);
    expect(screen.getByRole("button", { name: "Zoom out" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(parseInt(level(), 10)).toBeGreaterThan(start);
    expect(fitButton.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(parseInt(level(), 10)).toBe(start);
    expect(fitButton.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(fitButton);
    expect(parseInt(level(), 10)).toBe(start);
    expect(screen.getByTestId("global-view-sheet").style.width).not.toBe("");
  });

  it("lets zoom out stop at 100% whether Fit is above or below 100", () => {
    const level = () => parseInt(screen.getByLabelText("Zoom level").textContent, 10);
    const zoomOut = () => screen.getByRole("button", { name: "Zoom out" });
    const zoomIn = () => screen.getByRole("button", { name: "Zoom in" });

    const wide = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(2000);
    const tall = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(1200);
    try {
      renderModal({
        pins: [pinA, pinB],
        labels: { "pin-a": "001", "pin-b": "002" },
        corridorPairs: [{ a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" }],
      });
      expect(level()).toBeGreaterThan(100);
      expect(zoomOut().disabled).toBe(false);
      for (let i = 0; i < 8 && level() > 100; i += 1) {
        fireEvent.click(zoomOut());
      }
      expect(level()).toBe(100);
      expect(zoomOut().disabled).toBe(true);
    } finally {
      cleanup();
      wide.mockRestore();
      tall.mockRestore();
    }

    const midW = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
    const midH = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
    try {
      renderModal();
      expect(level()).toBeLessThan(100);
      for (let i = 0; i < 8 && level() < 100; i += 1) {
        fireEvent.click(zoomIn());
      }
      expect(level()).toBe(100);
      fireEvent.click(zoomIn());
      expect(level()).toBeGreaterThan(100);
      fireEvent.click(zoomOut());
      expect(level()).toBe(100);
    } finally {
      midW.mockRestore();
      midH.mockRestore();
    }
  });

  it("keeps vacant-side dots on without an Edit mode toggle", () => {
    renderModal({
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      ],
    });
    expect(screen.queryByRole("button", { name: "Edit mode" })).toBeNull();
    const dots = screen.getAllByTestId("global-view-vacant-leg");
    expect(dots.length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Connect / })).toBeNull();
    fireEvent.mouseEnter(dots[0]);
    expect(document.querySelectorAll('[data-connect-hover="true"]').length).toBeGreaterThan(0);
    fireEvent.mouseLeave(dots[0]);
    expect(document.querySelectorAll('[data-connect-hover="true"]')).toHaveLength(0);
  });

  it("saves a dragged vacant-dot connection so Grid and Iterate receive the same pair", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      ],
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    const from = screen.getByRole("button", { name: "Vacant south of Loc 001" });
    const to = screen.getByRole("button", { name: "Vacant north of Loc 003" });
    from.setPointerCapture = () => {};
    from.releasePointerCapture = () => {};
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(from, { pointerId: 1, clientX: 40, clientY: 50 });
    fireEvent.pointerUp(to, { pointerId: 1, clientX: 40, clientY: 50, button: 0 });
    expect(onCorridorOverridesChange).toHaveBeenCalledTimes(1);
    const added = onCorridorOverridesChange.mock.calls[0][0].added;
    expect(added).toHaveLength(1);
    expect(new Set([added[0].a, added[0].b])).toEqual(new Set(["001", "003"]));
    expect(added[0].fromSide).toBe("south");
    expect(added[0].toSide).toBe("north");
  });

  it("connects a vacant leg onto a location that already has a dash", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      ],
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    const from = screen.getByRole("button", { name: "Vacant north of Loc 001" });
    const to = screen.getByRole("button", { name: "Vacant north of Loc 002" });
    from.setPointerCapture = () => {};
    from.releasePointerCapture = () => {};
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(from, { pointerId: 1, clientX: 40, clientY: 50 });
    fireEvent.pointerUp(to, { pointerId: 1, clientX: 40, clientY: 50, button: 0 });
    expect(onCorridorOverridesChange).toHaveBeenCalled();
    const added = onCorridorOverridesChange.mock.calls.at(-1)[0].added;
    expect(added).toHaveLength(1);
    expect(new Set([added[0].fromSide, added[0].toSide])).toEqual(new Set(["north"]));
  });

  it("saves an unconnect so Grid and Iterate drop the pair", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    removeConnection("Loc 001 ↔ Loc 002");
    expect(onCorridorOverridesChange).toHaveBeenCalledTimes(1);
    const next = onCorridorOverridesChange.mock.calls[0][0];
    expect(next.removed).toContain("001|002");
  });

  it("unconnects one ATR midblock dash and leaves the other ATR and TMC lines", () => {
    const north = { id: "015", lat: 34.08, lng: -118.02 };
    const atr = { id: "atr-3", locIndex: "a003", locationKey: "atr:a003", lat: 34.075, lng: -118.02 };
    const south = { id: "016", lat: 34.07, lng: -118.02 };
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      pins: [north, atr, south],
      labels: { "015": "015", "atr-3": "a003", "016": "016" },
      cells: {},
      nodeSlots: {},
      corridorPairs: [
        { a: north, b: atr, key: "015|atr-3", approachA: "south", approachB: "north" },
        { a: atr, b: south, key: "atr-3|016", approachA: "south", approachB: "north" },
        { a: north, b: south, key: "015|016", approachA: "south", approachB: "north" },
      ],
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    expect(chipForPair(pairChipText("015", "a003"))).toBeTruthy();
    expect(chipForPair(pairChipText("016", "a003"))).toBeTruthy();
    expect(chipForPair(pairChipText("015", "016"))).toBeTruthy();
    removeConnection(pairChipText("015", "a003"));
    expect(chipForPair(pairChipText("015", "a003"))).toBeFalsy();
    expect(chipForPair(pairChipText("016", "a003"))).toBeTruthy();
    expect(chipForPair(pairChipText("015", "016"))).toBeTruthy();
    expect(onCorridorOverridesChange.mock.calls[0][0].removed).toEqual(["015|a003"]);
  });

  it("does not draw an autosave chip on the canvas", () => {
    renderModal({ saveStatus: "saving" });
    expect(screen.queryByTestId("global-view-save-status")).toBeNull();
  });

  it("opens locations on their saved schematic slots", () => {
    renderModal({
      savedSchematicLayout: {
        "001": { row: 3, col: 0 },
        "002": { row: 0, col: 1 },
        "003": { row: 0, col: 2 },
      },
    });
    const block = screen.getByRole("textbox", { name: "Location on this block, Loc 001" })
      .closest("[data-schematic-block]");
    expect(block.getAttribute("data-row")).toBe("3");
    expect(block.getAttribute("data-col")).toBe("0");
  });

  it("keeps a connected location on its slot after close and reopen", () => {
    let savedLayout = {};
    const onSchematicLayoutChange = vi.fn((next) => { savedLayout = next; });
    const onCorridorOverridesChange = vi.fn();
    const props = {
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      ],
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
      onSchematicLayoutChange,
    };
    const { rerender } = renderModal(props);
    const from = screen.getByRole("button", { name: "Vacant south of Loc 001" });
    const to = screen.getByRole("button", { name: "Vacant north of Loc 003" });
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(from, { pointerId: 1, clientX: 40, clientY: 50 });
    fireEvent.pointerUp(to, { pointerId: 1, clientX: 40, clientY: 50, button: 0 });
    expect(onSchematicLayoutChange).toHaveBeenCalled();
    const block = (code) => screen.getByRole("textbox", { name: `Location on this block, Loc ${code}` })
      .closest("[data-schematic-block]");
    const before = {
      a: { row: block("001").getAttribute("data-row"), col: block("001").getAttribute("data-col") },
      c: { row: block("003").getAttribute("data-row"), col: block("003").getAttribute("data-col") },
    };
    const added = onCorridorOverridesChange.mock.calls[0][0].added[0];
    const nextPairs = [
      { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      { a: pinA, b: pinC, key: "pin-a|pin-c", approachA: added.fromSide, approachB: added.toSide, manual: true },
    ];
    rerender(
      <BtFlowGlobalViewModal
        open={false}
        onClose={() => {}}
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={nextPairs}
        projectId="P-1"
        theme={theme}
        d={false}
        savedSchematicLayout={savedLayout}
      />,
    );
    rerender(
      <BtFlowGlobalViewModal
        open
        onClose={() => {}}
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={nextPairs}
        projectId="P-1"
        theme={theme}
        d={false}
        savedSchematicLayout={savedLayout}
      />,
    );
    expect(block("001").getAttribute("data-row")).toBe(before.a.row);
    expect(block("001").getAttribute("data-col")).toBe(before.a.col);
    expect(block("003").getAttribute("data-row")).toBe(before.c.row);
    expect(block("003").getAttribute("data-col")).toBe(before.c.col);
  });

  it("reopens a saved L even when auto neighbor dashes come back", async () => {
    let savedLayout = {};
    const onSchematicLayoutChange = vi.fn((next) => { savedLayout = next; });
    const onCorridorOverridesChange = vi.fn();
    const { rerender } = renderModal({
      onCorridorOverridesChange,
      onSchematicLayoutChange,
    });
    removeConnection("Loc 001 ↔ Loc 002");
    const from = screen.getByRole("button", { name: "Vacant south of Loc 001" });
    const to = screen.getByRole("button", { name: "Vacant north of Loc 003" });
    from.setPointerCapture = () => {};
    from.releasePointerCapture = () => {};
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(from, { pointerId: 1, clientX: 40, clientY: 50 });
    fireEvent.pointerUp(to, { pointerId: 1, clientX: 40, clientY: 50, button: 0 });
    expect(savedLayout.links?.some((row) => (
      new Set([row.a, row.b]).has("001") && new Set([row.a, row.b]).has("003")
    ))).toBe(true);
    expect(savedLayout.links?.some((row) => (
      new Set([row.a, row.b]).has("001") && new Set([row.a, row.b]).has("002")
    ))).toBe(false);
    rerender(
      <BtFlowGlobalViewModal
        open={false}
        onClose={() => {}}
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={corridorPairs}
        projectId="P-1"
        theme={theme}
        d={false}
        savedSchematicLayout={savedLayout}
      />,
    );
    rerender(
      <BtFlowGlobalViewModal
        open
        onClose={() => {}}
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={corridorPairs}
        projectId="P-1"
        theme={theme}
        d={false}
        savedSchematicLayout={savedLayout}
      />,
    );
    await waitFor(() => {
      expect(chipForPair("Loc 001 ↔ Loc 003")).toBeTruthy();
    });
    expect(chipForPair("Loc 001 ↔ Loc 002")).toBeFalsy();
  });

  it("undoes and redoes an unconnect", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    expect(screen.getByRole("button", { name: "Undo" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Redo" }).disabled).toBe(true);
    removeConnection("Loc 001 ↔ Loc 002");
    expect(onCorridorOverridesChange.mock.calls[0][0].removed).toContain("001|002");
    expect(screen.getByRole("button", { name: "Undo" }).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onCorridorOverridesChange.mock.calls.at(-1)[0].removed).not.toContain("001|002");
    expect(screen.getByRole("button", { name: "Redo" }).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(onCorridorOverridesChange.mock.calls.at(-1)[0].removed).toContain("001|002");
  });

  it("keeps each undo when two undos happen before the next render", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    removeConnection("Loc 001 ↔ Loc 002");
    removeConnection("Loc 002 ↔ Loc 003");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(onCorridorOverridesChange.mock.calls.at(-1)[0].removed).toEqual(["001|002"]);
  });

  it("zooms with the scroll wheel and pans by dragging the canvas", () => {
    renderModal();
    const view = screen.getByTestId("global-view-viewport");
    expect(view.className).toContain("overflow-hidden");
    expect(view.className).not.toContain("overflow-auto");
    const level = () => parseInt(screen.getByLabelText("Zoom level").textContent, 10);
    const start = level();
    fireEvent.wheel(view, { deltaY: -120, clientX: 40, clientY: 30 });
    expect(level()).toBeGreaterThan(start);
    const sheet = screen.getByTestId("global-view-sheet");
    const before = sheet.style.transform;
    view.setPointerCapture = () => {};
    view.releasePointerCapture = () => {};
    const point = (type, x, y) => fireEvent(view, new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 0,
    }));
    point("pointerdown", 10, 12);
    point("pointermove", 46, 40);
    point("pointerup", 46, 40);
    expect(sheet.style.transform).not.toBe(before);
    expect(sheet.style.transform).toBe("translate(36px, 28px)");
  });

  it("zooms with the scroll wheel after locations load", () => {
    const { rerender } = renderModal({
      pins: [],
      labels: {},
      cells: {},
      nodeSlots: {},
      corridorPairs: [],
    });
    expect(screen.queryByTestId("global-view-viewport")).toBeNull();
    rerender(
      <BtFlowGlobalViewModal
        open
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={corridorPairs}
        projectId="P-1"
        theme={theme}
        d={false}
      />,
    );
    const view = screen.getByTestId("global-view-viewport");
    const start = parseInt(screen.getByLabelText("Zoom level").textContent, 10);
    fireEvent.wheel(view, { deltaY: -120, clientX: 40, clientY: 30 });
    expect(parseInt(screen.getByLabelText("Zoom level").textContent, 10)).toBeGreaterThan(start);
  });

  it("still zooms with the scroll wheel after a theme change", () => {
    const { rerender } = renderModal();
    rerender(
      <BtFlowGlobalViewModal
        open
        pins={pins}
        labels={labels}
        cells={cells}
        nodeSlots={nodeSlots}
        corridorPairs={corridorPairs}
        projectId="P-1"
        theme={getUploadTheme(true)}
        d
      />,
    );
    const view = screen.getByTestId("global-view-viewport");
    const start = parseInt(screen.getByLabelText("Zoom level").textContent, 10);
    fireEvent.wheel(view, { deltaY: -120, clientX: 40, clientY: 30 });
    expect(parseInt(screen.getByLabelText("Zoom level").textContent, 10)).toBeGreaterThan(start);
  });

  it("does not close on Escape because it is a canvas view", () => {
    const onClose = vi.fn();
    renderModal({ onClose });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Global View" })).toBeTruthy();
  });

  it("uses the All Flow period window for Data tab counts", () => {
    const file = {
      intervals: ["9/12/2024 7:00", "9/12/2024 15:00"],
      movements: ["ET", "WT"],
      series: {
        ET: { values: [100, 40] },
        WT: { values: [100, 40] },
      },
    };
    renderModal({
      pinFileMap: { "pin-a": file, "pin-b": file, "pin-c": file },
      countPeriod: "PM",
      countFromMin: 15 * 60,
      countToMin: 15 * 60,
    });
    expect(screen.queryByRole("group", { name: "Count period" })).toBeNull();
    expect(screen.queryByRole("combobox", { name: "From time" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show intervals" }));
    expect(screen.getByRole("button", { name: "Hide intervals" })).toBeTruthy();
    expect(screen.getAllByText("3:00 pm").length).toBeGreaterThan(0);
    expect(screen.queryByText("7:00 am")).toBeNull();
  });

  describe("hand-edited counts", () => {
    const editFile = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15"],
      movements: ["ET", "WT"],
      series: { ET: { values: [100, 100] }, WT: { values: [100, 100] } },
    };

    function renderEditable() {
      const onSlotEdit = vi.fn();
      renderModal({
        pins: [pinA, pinB],
        corridorPairs: [corridorPairs[0]],
        pinFileMap: { "pin-a": editFile, "pin-b": editFile },
        onSlotEdit,
      });
      return onSlotEdit;
    }

    it("sends a schematic slot edit with the pin, the period window, and the shown file", () => {
      const onSlotEdit = renderEditable();
      const box = screen.getAllByRole("textbox", { name: /^Loc 001 slot / })[0];
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "345" } });
      fireEvent.blur(box);
      expect(onSlotEdit).toHaveBeenCalledTimes(1);
      const edit = onSlotEdit.mock.calls[0][0];
      expect(edit).toMatchObject({ pinId: "pin-a", raw: "345", file: editFile });
      expect(edit.slotKey).toMatch(/^[NSEW][LT]$/);
      expect(edit.fromMin).toBeLessThan(edit.toMin);
    });

    it("sends a data tab edit for one clock time when intervals are shown", () => {
      const onSlotEdit = renderEditable();
      fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
      fireEvent.click(screen.getByRole("button", { name: "Show intervals" }));
      const box = screen.getAllByRole("textbox", { name: /^Loc 002 .* at 7:15 am$/ })[0];
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "55" } });
      fireEvent.blur(box);
      expect(onSlotEdit).toHaveBeenCalledWith(expect.objectContaining({
        pinId: "pin-b", raw: "55", fromMin: 435, toMin: 435, file: editFile,
      }));
    });

    it("sends a data tab edit for the whole window on the period row", () => {
      const onSlotEdit = renderEditable();
      fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
      const box = screen.getAllByRole("textbox", { name: /^Loc 001 / })[0];
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "77" } });
      fireEvent.blur(box);
      const edit = onSlotEdit.mock.calls[0][0];
      expect(edit).toMatchObject({ pinId: "pin-a", raw: "77" });
      expect(edit.fromMin).toBeLessThan(edit.toMin);
    });

    it("drops a typed Data tab value when the counts underneath change", () => {
      const props = {
        pins: [pinA, pinB],
        corridorPairs: [corridorPairs[0]],
        pinFileMap: { "pin-a": editFile, "pin-b": editFile },
      };
      const view = renderModal({ ...props, files: [editFile] });
      fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
      const original = screen.getAllByRole("textbox", { name: /^Loc 001 / })[0].value;
      const box = screen.getAllByRole("textbox", { name: /^Loc 001 / })[0];
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: "77" } });
      fireEvent.blur(box);
      expect(screen.getAllByRole("textbox", { name: /^Loc 001 / })[0].value).toBe("77");

      view.rerender(
        <BtFlowGlobalViewModal
          open
          onClose={() => {}}
          pins={props.pins}
          labels={labels}
          cells={cells}
          nodeSlots={nodeSlots}
          corridorPairs={props.corridorPairs}
          pinFileMap={props.pinFileMap}
          files={[{ ...editFile }]}
          projectId="P-1"
          theme={theme}
          d={false}
        />,
      );
      expect(screen.getAllByRole("textbox", { name: /^Loc 001 / })[0].value).toBe(original);
    });

    it("keeps the schematic counts as plain numbers without an edit handler", () => {
      renderModal({ pinFileMap: { "pin-a": editFile, "pin-b": editFile, "pin-c": editFile } });
      expect(screen.queryAllByRole("textbox", { name: /slot / })).toHaveLength(0);
    });
  });

  it("counts each interval that needs review when intervals are shown", () => {
    const fileA = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15"],
      movements: ["ET"],
      series: { ET: { values: [100, 100] } },
    };
    const fileB = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15"],
      movements: ["EU"],
      series: { EU: { values: [150, 180] } },
    };
    renderModal({
      pins: [pinA, pinB],
      corridorPairs: [corridorPairs[0]],
      pinFileMap: { "pin-a": fileA, "pin-b": fileB },
      nodeSlots: { "pin-a": ["WL"], "pin-b": ["WT"] },
    });
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.getByText("Needs review (1)")).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "Show intervals" }));
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.getByText("Needs review (2)")).toBeTruthy();
      expect(screen.queryByText("Needs review (1)")).toBeNull();
    } else {
      expect(screen.queryByText(/Needs review/)).toBeNull();
      expect(screen.getByRole("button", { name: "Hide intervals" })).toBeTruthy();
    }
  });

  it("keeps Good when the total is within 5% even if one interval is not", () => {
    const fileA = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15", "9/12/2024 7:30"],
      movements: ["ET"],
      series: { ET: { values: [100, 1000, 1000] } },
    };
    const fileB = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15", "9/12/2024 7:30"],
      movements: ["EU"],
      series: { EU: { values: [130, 1000, 1000] } },
    };
    renderModal({
      pins: [pinA, pinB],
      corridorPairs: [corridorPairs[0]],
      pinFileMap: { "pin-a": fileA, "pin-b": fileB },
      nodeSlots: { "pin-a": ["WL"], "pin-b": ["WT"] },
    });
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    fireEvent.click(screen.getByRole("button", { name: "Show intervals" }));
    if (BT_FLOW_STATUS_COLUMN_ENABLED) {
      expect(screen.queryByText(/Needs review \(/)).toBeNull();
      expect(screen.getAllByText("Good").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Review").length).toBeGreaterThan(0);
    } else {
      expect(screen.queryByText("Good")).toBeNull();
      expect(screen.queryByText("Review")).toBeNull();
      expect(screen.queryByText(/Needs review/)).toBeNull();
    }
  });

  it("filters schematic and data counts from the All Flow day selection", () => {
    const dayFile = (day, loc, et, date) => ({
      file_name: `26-020098 Cars-${loc}.csv`,
      object_name: `${day}/26-020098 Cars-${loc}.csv`,
      intervals: [`${date} 7:00`],
      movements: ["ET", "WT"],
      series: { ET: { values: [et] }, WT: { values: [et] } },
    });
    renderModal({
      files: [
        dayFile("Day 1 CSV", "001", 100, "9/12/2024"),
        dayFile("Day 2 CSV", "001", 20, "9/13/2024"),
        dayFile("Day 1 CSV", "002", 100, "9/12/2024"),
        dayFile("Day 2 CSV", "002", 20, "9/13/2024"),
        dayFile("Day 1 CSV", "003", 100, "9/12/2024"),
        dayFile("Day 2 CSV", "003", 20, "9/13/2024"),
      ],
      selectedTypes: ["Cars"],
      countDays: ["9/12/2024"],
    });
    expect(screen.queryByRole("button", { name: "Days" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    expect(screen.getByRole("tab", { name: /^Data/ })).toBeTruthy();
  });

  it("drops stale All Flow day picks that are not in the files, on more than one loc set", () => {
    const dayFile = (projectId, day, loc, et, date) => ({
      file_name: `${projectId} Cars-${loc}.csv`,
      object_name: `${day}/${projectId} Cars-${loc}.csv`,
      intervals: [`${date} 7:00`],
      movements: ["ET", "WT"],
      series: { ET: { values: [et] }, WT: { values: [et] } },
    });
    const pairProps = (projectId, locA, locB) => ({
      open: true,
      pins: [
        { id: `pin-${locA}`, lat: 34.1, lng: -118.3 },
        { id: `pin-${locB}`, lat: 34.1, lng: -118.29 },
      ],
      labels: { [`pin-${locA}`]: locA, [`pin-${locB}`]: locB },
      cells: {
        [`pin-${locA}`]: slots({ ET: "100" }),
        [`pin-${locB}`]: slots({ WT: "120" }),
      },
      nodeSlots: { [`pin-${locA}`]: ALL_SLOTS, [`pin-${locB}`]: ALL_SLOTS },
      corridorPairs: [{
        a: { id: `pin-${locA}` },
        b: { id: `pin-${locB}` },
        key: `pin-${locA}|pin-${locB}`,
        approachA: "east",
        approachB: "west",
      }],
      files: [
        dayFile(projectId, "Day 1 CSV", locA, 100, "9/12/2024"),
        dayFile(projectId, "Day 2 CSV", locA, 20, "9/13/2024"),
        dayFile(projectId, "Day 1 CSV", locB, 100, "9/12/2024"),
        dayFile(projectId, "Day 2 CSV", locB, 20, "9/13/2024"),
      ],
      selectedTypes: ["Cars"],
      theme,
      d: false,
    });

    render(<BtFlowGlobalViewModal {...pairProps("26-020098", "001", "002")} countDays={["1/1/1999"]} />);
    expect(screen.getAllByText("0% | 0 | 0%").length).toBeGreaterThan(0);
    expect(screen.queryByText("20% | +20 | -17%")).toBeNull();
    cleanup();

    render(<BtFlowGlobalViewModal {...pairProps("26-430168", "015", "016")} countDays={["1/1/1999", "9/12/2024"]} />);
    expect(screen.getAllByText("0% | 0 | 0%").length).toBeGreaterThan(0);
    expect(screen.queryByText("20% | +20 | -17%")).toBeNull();
  });

  it("places Open in new tab next to Redo on more than one loc set", () => {
    const onOpenInNewTab = vi.fn();
    renderModal({ onOpenInNewTab });
    const redo = screen.getByRole("button", { name: "Redo" });
    const openTab = screen.getByRole("button", { name: "Open in new tab" });
    expect(redo.compareDocumentPosition(openTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(openTab);
    expect(onOpenInNewTab).toHaveBeenCalledTimes(1);
    cleanup();

    render(
      <BtFlowGlobalViewModal
        open
        pins={[{ id: "pin-015", lat: 34.1, lng: -118.3 }, { id: "pin-016", lat: 34.1, lng: -118.29 }]}
        labels={{ "pin-015": "015", "pin-016": "016" }}
        cells={{
          "pin-015": slots({ ET: "10" }),
          "pin-016": slots({ WT: "10" }),
        }}
        nodeSlots={{ "pin-015": ALL_SLOTS, "pin-016": ALL_SLOTS }}
        corridorPairs={[{
          a: { id: "pin-015" },
          b: { id: "pin-016" },
          key: "pin-015|pin-016",
          approachA: "east",
          approachB: "west",
        }]}
        theme={theme}
        d={false}
        onOpenInNewTab={onOpenInNewTab}
      />,
    );
    const redoB = screen.getByRole("button", { name: "Redo" });
    const openB = screen.getByRole("button", { name: "Open in new tab" });
    expect(redoB.compareDocumentPosition(openB) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /^Data/ }));
    expect(screen.queryByRole("button", { name: "Redo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open in new tab" })).toBeTruthy();
  });

  it("still shows Open in new tab when the handler is passed on a view tab", () => {
    renderModal({ onOpenInNewTab: vi.fn() });
    expect(screen.getByRole("button", { name: "Open in new tab" })).toBeTruthy();
  });

  it("keeps schematic zoom tools without Flow Type checkboxes", () => {
    renderModal({
      flowTypes: ["Volume", "Cars"],
      selectedTypes: ["Volume"],
      onFlowTypeSelection: vi.fn(),
    });
    expect(screen.queryByRole("group", { name: "Flow Type" })).toBeNull();
    const zoom = screen.getByTestId("global-view-zoom");
    const toolbar = screen.getByTestId("global-view-toolbar");
    const viewport = screen.getByTestId("global-view-viewport");
    expect(toolbar.contains(zoom)).toBe(true);
    expect(toolbar.className).toMatch(/shrink-0/);
    expect(viewport.contains(toolbar)).toBe(false);
    expect(screen.queryByRole("button", { name: "Edit mode" })).toBeNull();
    expect(screen.getByRole("button", { name: "Redo" })).toBeTruthy();
  });

  it("notes when ATR class files have no declared combination", () => {
    renderModal({
      flowTypes: ["Volume", "Cars"],
      selectedTypes: ["Volume", "Cars"],
      onFlowTypeSelection: vi.fn(),
      atrClassHint: "ATR location counts stay on Volume until classes are declared as a vehicle type.",
    });
    expect(screen.getByTestId("global-view-atr-class-hint").textContent).toMatch(/stay on Volume/i);
  });

  it("does not draw Flow Type checkboxes on the canvas", () => {
    renderModal({
      flowTypes: ["Cars", "Duals", "TTST"],
      selectedTypes: ["Cars"],
      onFlowTypeSelection: vi.fn(),
    });
    expect(screen.queryByRole("checkbox", { name: "Cars" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Duals" })).toBeNull();
  });

  it("explains an empty project instead of drawing an empty grid", () => {
    renderModal({ pins: [], corridorPairs: [] });
    expect(screen.getByText(/No locations yet/)).toBeTruthy();
  });

  it("keeps east-west percentages as stacked pills and north-south ones as columns", () => {
    renderModal();
    const eastWest = [...document.querySelectorAll("[data-chip-stack]")];
    expect(eastWest.length).toBeGreaterThan(0);
    expect(eastWest.every((node) => node.getAttribute("data-chip-stack") === "h")).toBe(true);
    expect(document.querySelectorAll("[data-chip-orient='horizontal']").length).toBeGreaterThan(0);
    expect(document.querySelector("[data-chip-orient='vertical']")).toBeNull();

    cleanup();
    const north = { id: "015", lat: 34.08, lng: -118.02 };
    const south = { id: "016", lat: 34.07, lng: -118.02 };
    const nsSlots = {
      "015": slots({ SL: "100", ST: "80" }),
      "016": slots({ NL: "50", NT: "90" }),
    };
    renderModal({
      pins: [north, south],
      labels: { "015": "015", "016": "016" },
      cells: nsSlots,
      nodeSlots: { "015": ALL_SLOTS, "016": ALL_SLOTS },
      corridorPairs: [
        { a: north, b: south, key: "015|016", approachA: "south", approachB: "north" },
      ],
    });
    const northSouth = [...document.querySelectorAll("[data-chip-stack]")];
    expect(northSouth.length).toBeGreaterThan(0);
    expect(northSouth.every((node) => node.getAttribute("data-chip-stack") === "v")).toBe(true);
    expect(document.querySelectorAll("[data-chip-orient='vertical']").length).toBeGreaterThan(0);
    expect(document.querySelector("[data-chip-orient='horizontal']")).toBeNull();
    expect(northSouth[0].querySelectorAll("[data-chip-sep='h']").length).toBeGreaterThan(0);
    expect(northSouth[0].textContent).not.toMatch(/\|/);
    expect(northSouth[0].textContent).not.toMatch(/→/);
    expect(northSouth[0].textContent).not.toMatch(/Loc 015 ↔ Loc 016/);

    cleanup();
    const tmc = { id: "001", lat: 34.09, lng: -118.04 };
    const atr = { id: "a001", lat: 34.07, lng: -118.04 };
    renderModal({
      pins: [tmc, atr],
      labels: { "001": "001", a001: "a001" },
      cells: {
        "001": slots({ SL: "50", ST: "40" }),
        a001: slots({ NL: "200", NT: "180" }),
      },
      nodeSlots: { "001": ALL_SLOTS, a001: ALL_SLOTS },
      corridorPairs: [
        { a: tmc, b: atr, key: "001|a001", approachA: "south", approachB: "north" },
      ],
    });
    expect(document.querySelector("[data-chip-stack]").getAttribute("data-chip-stack")).toBe("v");
    expect(document.querySelectorAll("[data-chip-orient='vertical']").length).toBeGreaterThan(0);
  });

  it("parks a turn's percentages off the L", () => {
    renderModal({
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west" },
      ],
      corridorOverrides: { removed: [], added: [], streets: {} },
    });
    const from = screen.getByRole("button", { name: "Vacant south of Loc 001" });
    const to = screen.getByRole("button", { name: "Vacant west of Loc 003" });
    from.setPointerCapture = () => {};
    from.releasePointerCapture = () => {};
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(from, { pointerId: 1, clientX: 40, clientY: 50 });
    fireEvent.pointerUp(to, { pointerId: 1, clientX: 40, clientY: 50, button: 0 });
    const park = document.querySelector("[data-chip-stack='park']");
    expect(park).toBeTruthy();
    const parkOrients = [...park.querySelectorAll("[data-chip-orient]")];
    expect(parkOrients.every((node) => node.getAttribute("data-chip-orient") === "vertical")).toBe(true);
    expect(park.textContent).not.toMatch(/→/);
    if (park.textContent.includes("%")) {
      expect(park.querySelectorAll("[data-chip-sep='h']").length).toBeGreaterThan(0);
    }
  });

  it("opens iterate for the clicked pair and shrinks the right panel", () => {
    renderModal();
    fireEvent.click(chipForPair("Loc 001 ↔ Loc 002"));
    const panel = screen.getByRole("region", { name: "Iterate" });
    expect(within(panel).getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Shrink iterate panel" }).className).toMatch(/opacity-0/);
    expect(screen.getByRole("button", { name: "Shrink iterate panel" }).className).toMatch(/group-hover\/iterate:opacity-100/);
    const highlighted = () => [...document.querySelectorAll("[data-iterate='true']")]
      .map((node) => node.getAttribute("data-loc-code"))
      .sort();
    expect(highlighted()).toEqual(["001", "002"]);
    fireEvent.click(chipForPair("Loc 002 ↔ Loc 003"));
    const open = screen.getByRole("region", { name: "Iterate" });
    expect(within(open).getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
    expect(within(open).getByText("Loc 002 ↔ Loc 003")).toBeTruthy();
    expect(screen.getByTestId("global-view-iterate-scroll").className).toMatch(/overflow-y-auto/);
    expect(highlighted()).toEqual(["001", "002", "003"]);
    fireEvent.click(screen.getByRole("button", { name: "Shrink iterate panel" }));
    const expand = screen.getByRole("button", { name: "Expand iterate panel" });
    expect(expand).toBeTruthy();
    expect(expand.className).toMatch(/opacity-100/);
    expect(expand.className).toMatch(/h-11/);
    fireEvent.click(expand);
    expect(screen.getByRole("button", { name: "Shrink iterate panel" })).toBeTruthy();
  });

  it("does not show the TMC street name in the iterate panel", () => {
    renderModal({
      corridorPairs: [
        { a: pinA, b: pinB, key: "pin-a|pin-b", approachA: "east", approachB: "west", street: "Havana Ave" },
        { a: pinB, b: pinC, key: "pin-b|pin-c", approachA: "east", approachB: "west", street: "Lincoln St" },
      ],
    });
    fireEvent.click(chipForPair("Loc 001 ↔ Loc 002"));
    fireEvent.click(chipForPair("Loc 002 ↔ Loc 003"));
    const panel = screen.getByRole("region", { name: "Iterate" });
    expect(within(panel).queryByText("Havana Ave")).toBeNull();
    expect(within(panel).queryByText("Lincoln St")).toBeNull();
    expect(within(panel).queryByText(/North \/ south corridor/)).toBeNull();
    expect(within(panel).queryByText(/East \/ west corridor/)).toBeNull();
    expect(within(panel).getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
  });

  it("keeps iterate after Global View is hidden and shown again", () => {
    const { rerender } = renderModal();
    fireEvent.click(chipForPair("Loc 001 ↔ Loc 002"));
    expect(screen.getByRole("region", { name: "Iterate" })).toBeTruthy();
    const shared = {
      onClose: () => {},
      pins,
      labels,
      cells,
      nodeSlots,
      corridorPairs,
      projectId: "P-1",
      theme,
      d: false,
    };
    rerender(<BtFlowGlobalViewModal open={false} {...shared} />);
    expect(screen.queryByRole("region", { name: "Global View" })).toBeNull();
    rerender(<BtFlowGlobalViewModal open {...shared} />);
    expect(screen.getByRole("region", { name: "Iterate" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Iterate" })).getByText("Loc 001 ↔ Loc 002")).toBeTruthy();
    expect([...document.querySelectorAll("[data-iterate='true']")].map((node) => node.getAttribute("data-loc-code")).sort())
      .toEqual(["001", "002"]);
  });

  it("opens iterate from a north-south percentage", () => {
    const north = { id: "015", lat: 34.08, lng: -118.02 };
    const south = { id: "016", lat: 34.07, lng: -118.02 };
    renderModal({
      pins: [north, south],
      labels: { "015": "015", "016": "016" },
      cells: {},
      nodeSlots: {},
      corridorPairs: [
        { a: north, b: south, key: "015|016", approachA: "south", approachB: "north" },
      ],
    });
    fireEvent.click(chipForPair(pairChipText("015", "016")));
    expect(within(screen.getByRole("region", { name: "Iterate" })).getByText(pairChipText("015", "016"))).toBeTruthy();
    expect([...document.querySelectorAll("[data-iterate='true']")].map((node) => node.getAttribute("data-loc-code")).sort())
      .toEqual(["015", "016"]);
  });

  it("shows interval rows in the iterate panel like Map View", () => {
    const file = {
      intervals: ["9/12/2024 7:00", "9/12/2024 7:15"],
      movements: ["ET", "WT", "EL", "WL"],
      series: {
        ET: { values: [40, 60] },
        WT: { values: [40, 60] },
        EL: { values: [10, 10] },
        WL: { values: [10, 10] },
      },
    };
    renderModal({
      pinFileMap: { "pin-a": file, "pin-b": file, "pin-c": file },
    });
    fireEvent.click(chipForPair("Loc 001 ↔ Loc 002"));
    const panel = screen.getByRole("region", { name: "Iterate" });
    expect(within(panel).getByText("7:00 am")).toBeTruthy();
    expect(within(panel).getByText("7:15 am")).toBeTruthy();
    expect(within(panel).getAllByText("Total").length).toBeGreaterThan(0);
  });

  it("removes a connection from a right-click on the line", () => {
    const onCorridorOverridesChange = vi.fn();
    renderModal({
      corridorOverrides: { removed: [], added: [], streets: {} },
      onCorridorOverridesChange,
    });
    const line = screen.getByTestId("global-view-sheet").querySelector("svg g");
    fireEvent.contextMenu(line);
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(onCorridorOverridesChange).toHaveBeenCalled();
    expect(onCorridorOverridesChange.mock.calls[0][0].removed.length).toBeGreaterThan(0);
  });
});
