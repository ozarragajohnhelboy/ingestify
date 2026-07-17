import json
import sys


def safe_text(value, max_len=180):
    text = (value or "").replace("\n", " ").replace("|", "\\|").strip()
    if len(text) > max_len:
        return text[: max_len - 3] + "..."
    return text


def semgrep_findings(report):
    return (report or {}).get("results", [])


def append_semgrep_guard(report_path, summary_path):
    with open(report_path, encoding="utf-8") as fh:
        report = json.load(fh)

    results = semgrep_findings(report)
    errors = [
        finding
        for finding in results
        if (finding.get("extra") or {}).get("severity", "").upper() == "ERROR"
    ]

    with open(summary_path, "a", encoding="utf-8") as out:
        out.write("## Semgrep PR Guard\n")
        out.write(f"- ERROR findings: {len(errors)}\n")
        if errors:
            out.write("\nTop ERROR findings (up to 20):\n\n")
            out.write("| Severity | Rule | File | Message |\n")
            out.write("|---|---|---|---|\n")
            for finding in errors[:20]:
                extra = finding.get("extra") or {}
                severity = (extra.get("severity") or "UNKNOWN").upper()
                rule = finding.get("check_id") or "unknown-rule"
                path = finding.get("path") or "unknown-path"
                message = safe_text(extra.get("message") or "")
                out.write(f"| {severity} | {rule} | {path} | {message} |\n")

    print(len(errors))


def append_semgrep_summary(report_path, summary_path, header, mode):
    with open(report_path, encoding="utf-8") as fh:
        report = json.load(fh)

    results = semgrep_findings(report)
    counts = {"ERROR": 0, "WARNING": 0, "INFO": 0}
    for finding in results:
        severity = (finding.get("extra") or {}).get("severity", "").upper()
        if severity in counts:
            counts[severity] += 1

    with open(summary_path, "a", encoding="utf-8") as out:
        if mode == "quality":
            out.write("\n")
        out.write(f"## {header}\n")
        out.write(f"- Total findings: {len(results)}\n")
        out.write(f"- ERROR: {counts['ERROR']}\n")
        out.write(f"- WARNING: {counts['WARNING']}\n")
        out.write(f"- INFO: {counts['INFO']}\n")

        if mode == "blocking":
            rows = [
                finding
                for finding in results
                if (finding.get("extra") or {}).get("severity", "").upper() in {"ERROR", "WARNING"}
            ]
            if rows:
                out.write("\nTop security findings (up to 20):\n\n")
                out.write("| Severity | Rule | File | Message |\n")
                out.write("|---|---|---|\n")
                for finding in rows[:20]:
                    extra = finding.get("extra") or {}
                    severity = (extra.get("severity") or "UNKNOWN").upper()
                    rule = finding.get("check_id") or "unknown-rule"
                    path = finding.get("path") or "unknown-path"
                    message = safe_text(extra.get("message") or "")
                    out.write(f"| {severity} | {rule} | {path} | {message} |\n")

        if mode == "quality":
            rows = [
                finding
                for finding in results
                if (finding.get("extra") or {}).get("severity", "").upper() in {"ERROR", "WARNING"}
            ]
            if rows:
                out.write("\nTop quality findings (up to 15):\n\n")
                out.write("| Severity | Rule | File | Message |\n")
                out.write("|---|---|---|---|\n")
                for finding in rows[:15]:
                    extra = finding.get("extra") or {}
                    severity = (extra.get("severity") or "UNKNOWN").upper()
                    rule = finding.get("check_id") or "unknown-rule"
                    path = finding.get("path") or "unknown-path"
                    message = safe_text(extra.get("message") or "")
                    out.write(f"| {severity} | {rule} | {path} | {message} |\n")


def append_trivy_summary(report_path, summary_path):
    with open(report_path, encoding="utf-8") as fh:
        report = json.load(fh)

    rows = []
    for result in report.get("Results", []):
        target = result.get("Target") or "unknown-target"

        for vuln in result.get("Vulnerabilities") or []:
            severity = (vuln.get("Severity") or "").upper()
            if severity in {"CRITICAL", "HIGH"}:
                rows.append(
                    {
                        "severity": severity,
                        "kind": "vulnerability",
                        "id": vuln.get("VulnerabilityID") or "unknown-id",
                        "target": target,
                        "package": vuln.get("PkgName") or "-",
                        "fixed": vuln.get("FixedVersion") or "-",
                        "title": vuln.get("Title") or "",
                    }
                )

        for misconfig in result.get("Misconfigurations") or []:
            severity = (misconfig.get("Severity") or "").upper()
            if severity in {"CRITICAL", "HIGH"}:
                rows.append(
                    {
                        "severity": severity,
                        "kind": "misconfiguration",
                        "id": misconfig.get("ID") or "unknown-id",
                        "target": target,
                        "package": "-",
                        "fixed": "-",
                        "title": misconfig.get("Title") or misconfig.get("Message") or "",
                    }
                )

    critical = sum(1 for row in rows if row["severity"] == "CRITICAL")
    high = sum(1 for row in rows if row["severity"] == "HIGH")
    rows.sort(key=lambda row: (0 if row["severity"] == "CRITICAL" else 1, row["kind"], row["id"]))

    with open(summary_path, "a", encoding="utf-8") as out:
        out.write("\n## Trivy Summary\n")
        out.write(f"- CRITICAL: {critical}\n")
        out.write(f"- HIGH: {high}\n")

        if rows:
            out.write("\nTop Trivy findings (up to 25):\n\n")
            out.write("| Severity | Type | ID | Target | Package | Fixed Version | Title |\n")
            out.write("|---|---|---|---|---|---|---|\n")
            for row in rows[:25]:
                title = safe_text(row["title"])
                out.write(
                    f"| {row['severity']} | {row['kind']} | {row['id']} | {row['target']} | {row['package']} | {row['fixed']} | {title} |\n"
                )


def main():
    if len(sys.argv) < 2:
        raise SystemExit("usage: security_summary.py <command> [args...]")

    command = sys.argv[1]
    if command == "semgrep-guard":
        append_semgrep_guard(sys.argv[2], sys.argv[3])
        return

    if command == "semgrep-summary":
        append_semgrep_summary(sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5])
        return

    if command == "trivy-summary":
        append_trivy_summary(sys.argv[2], sys.argv[3])
        return

    raise SystemExit(f"unknown command: {command}")


if __name__ == "__main__":
    main()
