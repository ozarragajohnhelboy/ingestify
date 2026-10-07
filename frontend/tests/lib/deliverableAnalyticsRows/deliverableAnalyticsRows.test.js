import { describe, expect, it } from "vitest";
import {
  buildDeliverableMcAnalyticsRows,
  buildDeliverableTrjAnalyticsRows,
  deliverableHasSpeedFacts,
} from "@/lib/deliverableAnalyticsRows.js";

describe("buildDeliverableMcAnalyticsRows", () => {
  it("maps volume rows to McAnalytics file shape", () => {
    const rows = buildDeliverableMcAnalyticsRows(
      [
        {
          trans_id: "abc",
          file_name: "18040.PRN",
          created_at: "2026-01-01T00:00:00Z",
          kind: "volume",
          loc_index: "18040",
          rows: [
            { interval_start: "2026-01-01T08:00:00", movement: "NT", count_value: 12 },
          ],
        },
      ],
      { projectId: "NO_PROJ_ID", locationId: "18040" },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("VOLUME");
    expect(rows[0].rows[0].movement).toBe("NT");
    expect(rows[0].projectId).toBe("NO_PROJ_ID");
  });

  it("splits multi-worksheet deliverables into separate virtual files", () => {
    const rows = buildDeliverableMcAnalyticsRows([
      {
        trans_id: "x",
        file_name: "book.xlsx",
        worksheets: ["AM", "PM"],
        rows: [
          { interval_start: "2026-01-01T08:00:00", worksheet: "AM", movement: "NT", count_value: 1 },
          { interval_start: "2026-01-01T09:00:00", worksheet: "PM", movement: "ST", count_value: 2 },
        ],
      },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.fileName)).toEqual([
      "book.xlsx — AM",
      "book.xlsx — PM",
    ]);
  });

  it("maps speed rows to TRJ analytics shape", () => {
    expect(buildDeliverableMcAnalyticsRows([
      {
        trans_id: "s",
        file_name: "speed.csv",
        rows: [{ interval_start: "2026-01-01T08:00:00", movement: "NT", speed: 45 }],
      },
    ])).toHaveLength(0);

    const trjRows = buildDeliverableTrjAnalyticsRows([
      {
        trans_id: "s",
        file_name: "speed.csv",
        rows: [{ interval_start: "2026-01-01T08:00:00", movement: "NB", speed: 45 }],
      },
    ]);
    expect(trjRows).toHaveLength(1);
    expect(trjRows[0].rows[0]).toMatchObject({
      speed_value: 45,
      count_value: 1,
      movement: "NB",
    });
    expect(
      deliverableHasSpeedFacts([
        { rows: [{ interval_start: "2026-01-01T08:00:00", speed: 45 }] },
      ]),
    ).toBe(true);
  });
});
