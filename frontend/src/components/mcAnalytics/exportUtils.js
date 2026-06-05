/**
 * Processes, normalizes, and transforms analytical telemetry layers into standard interchange sets.
 * Offers standard tabular arrays or relational star schemas optimized for modern reporting environments like Microsoft Power BI.
 */

export function exportMcData(rows, config = {}) {
    const { format = "csv_pbi", includeMetadata = false, fileName = "metrocount-export", stats = {} } = config;
  
    if (format === "pdf") {
      generatePdfReport(rows, fileName, stats);
      return;
    }
  
    let fileContent = "";
    let explicitFileName = `${fileName.replace(/\.[^/.]+$/, "")}-${Date.now()}`;
  
    if (format === "csv_pbi") {
      // Generates a denormalized relational architecture perfectly optimized for DAX parsing engine
      // Splits elements out to prevent complex data mutation cycles inside the modeling panel
      const headers = "Timestamp,Date_Key,Hour_Interval,Volume_Count,Directional_Movement,Lane_Identifier\n";
      const dataLines = rows.map((r) => {
        const baseIso = r.interval_start ? new Date(r.interval_start).toISOString() : new Date().toISOString();
        const dateKey = baseIso.split("T")[0]; // YYYY-MM-DD
        const hourInterval = baseIso.split("T")[1].substring(0, 5); // HH:mm
        const count = r.count_value ?? 0;
        const movement = r.movement || "Unassigned";
        const lane = r.lane ? `Lane ${r.lane}` : "Combined";
        
        return `${baseIso},${dateKey},${hourInterval},${count},"${movement}","${lane}"`;
      }).join("\n");
  
      fileContent = headers + dataLines;
      explicitFileName += "-powerbi-ready.csv";
    } else {
      // Standard processing standard output matrix
      const headers = "Timestamp,Count,Movement,Lane\n";
      const dataLines = rows
        .map((r) => `${r.interval_start || ""},${r.count_value || 0},"${r.movement || ""}","${r.lane || ""}"`)
        .join("\n");
        
      fileContent = headers + dataLines;
      explicitFileName += "-flat.csv";
    }
  
    // Prepend metadata blocks if checked (adds visibility context, ignored during simple DB parsing when skipped)
    if (includeMetadata) {
      const metaHeader = `# METROCOUNT BI DATA SOURCE EXPORT\n# Generated: ${new Date().toISOString()}\n# Total Elements Sampled: ${rows.length}\n# Total Volumetric Count: ${stats.total || "N/A"}\n# ------------------------------------------------\n`;
      fileContent = metaHeader + fileContent;
    }
  
    const blob = new Blob([fileContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    
    anchor.href = url;
    anchor.download = explicitFileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }
  
  /**
   * Handles generating a visual semantic analytical run layout
   * Plugs in cleanly via client windows printing stack or structured file canvas conversions
   */
  function generatePdfReport(rows, fileName, stats) {
    const printWindow = window.open("", "_blank");
    const isDark = document.documentElement.classList.contains("dark");
    
    const htmlLayout = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Traffic Analytics Summary - ${fileName}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: ${isDark ? '#f8fafc' : '#1e293b'}; background: ${isDark ? '#0f172a' : '#ffffff'}; padding: 40px; }
          .header { border-b: 2px solid #3b82f6; padding-bottom: 12px; margin-bottom: 24px; }
          .title { font-size: 24px; font-weight: 700; color: #3b82f6; }
          .meta-grid { display: grid; grid-template-cols: repeat(3, 1fr); gap: 16px; margin-bottom: 32px; background: ${isDark ? '#1e293b' : '#f1f5f9'}; padding: 16px; rounded-lg: 8px; }
          .meta-card { display: flex; flex-direction: column; }
          .meta-label { font-size: 10px; uppercase font-weight: 600; color: #64748b; }
          .meta-val { font-size: 16px; font-weight: 700; }
          table { w: 100%; border-collapse: collapse; text-align: left; font-size: 12px; }
          th { background: #3b82f6; color: white; padding: 10px; }
          td { padding: 10px; border-bottom: 1px solid ${isDark ? '#334155' : '#e2e8f0'}; }
          @media print { .no-print { display: none; } }
        </style>
      </head>
      <body>
        <div class="header">
          <div class="title">MetroCount Executive Traffic Digest</div>
          <div style="font-size: 11px; color: #64748b; margin-top: 4px;">Source Dataset Identifier: ${fileName}</div>
        </div>
        <div class="meta-grid">
          <div class="meta-card"><span class="meta-label">Total Logged Vehicles</span><span class="meta-val">${(stats.total || 0).toLocaleString()}</span></div>
          <div class="meta-card"><span class="meta-label">Sample Data Points</span><span class="meta-val">${rows.length.toLocaleString()}</span></div>
          <div class="meta-card"><span class="meta-label">Generation Date Timestamp</span><span class="meta-val">${new Date().toLocaleDateString()}</span></div>
        </div>
        <h3>Sample Summary Run (First 25 Streams)</h3>
        <table>
          <thead>
            <tr><th>Interval Timestamp Window</th><th>Calculated Volume Count</th><th>Movement Vector</th><th>Lane Assignment</th></tr>
          </thead>
          <tbody>
            ${rows.slice(0, 25).map(r => `
              <tr>
                <td>${r.interval_start ? new Date(r.interval_start).toLocaleString() : "—"}</td>
                <td><b>${r.count_value || 0}</b></td>
                <td>${r.movement || "All"}</td>
                <td>${r.lane ? `Lane ${r.lane}` : "All Lanes"}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <script>window.onload = function() { window.print(); }</script>
      </body>
      </html>
    `;
  
    printWindow.document.open();
    printWindow.document.write(htmlLayout);
    printWindow.document.close();
  }