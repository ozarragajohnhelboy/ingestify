// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AnalyticsAlgReport from "@/components/AnalyticsAlgReport.jsx";
import { getUploadTheme } from "@/lib/uploadTheme.js";

const fetchProjectAlgReport = vi.fn();
const openBtFlowCompareStandaloneTab = vi.fn();

vi.mock("@/api/ops.js", () => ({
  fetchProjectAlgReport: (...args) => fetchProjectAlgReport(...args),
}));
vi.mock("@/lib/btFlowCompareLaunch.js", () => ({
  openBtFlowCompareStandaloneTab: (...args) => openBtFlowCompareStandaloneTab(...args),
}));

const theme = getUploadTheme(true);

function location(id, interval) {
  return {
    location_id: id,
    movements: ["NT", "ST"],
    intervals: [interval],
  };
}

const ACCEPTED = {
  interval_start: "2026-05-05T07:00:00",
  movement_counts: { NT: 5, ST: 2 },
  original_algorithm_counts: { NT: 4, ST: 2 },
  manual_counts: { NT: 5, ST: 2 },
  review_decision: "accepted",
};

const SAVED = {
  ok: true,
  found: true,
  locations: [
    location("001", ACCEPTED),
    location("002", {
      interval_start: "2026-05-05T07:00:00",
      movement_counts: { NT: 9, ST: 1 },
      original_algorithm_counts: { NT: 9, ST: 1 },
      manual_counts: {},
      review_decision: null,
    }),
  ],
};

function renderReport(projectId = "26-770145", locationId = "") {
  return render(<AnalyticsAlgReport projectId={projectId} locationId={locationId} d theme={theme} />);
}

describe("AnalyticsAlgReport", () => {
  beforeEach(() => {
    fetchProjectAlgReport.mockResolvedValue(SAVED);
  });

  afterEach(() => {
    cleanup();
    fetchProjectAlgReport.mockReset();
    openBtFlowCompareStandaloneTab.mockReset();
  });

  it("opens All Flow for the project once a finished ALG report exists", async () => {
    renderReport();
    await waitFor(() => expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "All Flow" }));
    expect(fetchProjectAlgReport).toHaveBeenCalledWith("26-770145");
    expect(openBtFlowCompareStandaloneTab).toHaveBeenCalledWith({
      projectId: "26-770145",
      atrStudy: true,
    });
  });

  it("keeps All Flow off when nothing was finished, and says so in the view", async () => {
    fetchProjectAlgReport.mockResolvedValue({ ok: true, found: false, locations: [] });
    renderReport();
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    expect(await screen.findByText("No finished ALG report for this project yet.")).toBeTruthy();
  });

  it("opens the ALG report on the Project Explorer location, not the first saved location", async () => {
    renderReport("26-770145", "002");
    await waitFor(() => expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    const picker = await screen.findByLabelText("ALG report location");
    expect(picker.value).toBe("002");
    expect(screen.queryByText("Original: 4")).toBeNull();
    expect(screen.queryByText("Accepted")).toBeNull();
  });

  it("treats a padded explorer location as the matching saved ALG location", async () => {
    renderReport("26-430064", "2");
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    expect((await screen.findByLabelText("ALG report location")).value).toBe("002");
  });

  it("opens the ALG report on a second loc set from Project Explorer", async () => {
    fetchProjectAlgReport.mockResolvedValue({
      ok: true,
      found: true,
      locations: [
        location("004", ACCEPTED),
        location("005", {
          interval_start: "2026-05-05T07:00:00",
          movement_counts: { NT: 9, ST: 1 },
          original_algorithm_counts: { NT: 9, ST: 1 },
          manual_counts: {},
          review_decision: null,
        }),
      ],
    });
    renderReport("26-430064", "005");
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    expect((await screen.findByLabelText("ALG report location")).value).toBe("005");
    expect(screen.queryByText("Original: 4")).toBeNull();
  });

  it("does not show another location's ALG report when the explorer location has none", async () => {
    renderReport("26-770145", "009");
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    expect(await screen.findByText("No finished ALG report for this location yet.")).toBeTruthy();
  });

  it("shows the read-only report and switches between locations", async () => {
    renderReport();
    await waitFor(() => expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));

    const picker = await screen.findByLabelText("ALG report location");
    expect(within(picker).getAllByRole("option").map((option) => option.textContent)).toEqual(["001", "002"]);
    expect(screen.getByText("05/05/2026 7:00")).toBeTruthy();
    expect(screen.getByText("Original: 4")).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();

    fireEvent.change(picker, { target: { value: "002" } });
    expect(screen.queryByText("Original: 4")).toBeNull();
    expect(screen.queryByText("Accepted")).toBeNull();
  });

  it("reads the latest saved report again each time the view is opened", async () => {
    renderReport();
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalledTimes(2));
  });

  it("shows the server message when the report cannot be loaded", async () => {
    fetchProjectAlgReport.mockRejectedValue({ response: { data: { detail: "Database is not configured." } } });
    renderReport();
    await waitFor(() => expect(fetchProjectAlgReport).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "ALG Report" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Database is not configured.");
    expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(true);
  });

  it("does not read anything without a project", () => {
    renderReport("");
    expect(fetchProjectAlgReport).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "All Flow" }).disabled).toBe(true);
  });
});
