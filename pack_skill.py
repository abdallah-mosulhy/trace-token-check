"""Reproducible self-contained Agent Skill archive."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


if __name__ == "__main__":
    Path("dist").mkdir(exist_ok=True)
    with ZipFile("dist/trace-token-check-skill.zip", "w") as archive:
        for name in ("SKILL.md", "LICENSE", "cli.mjs", "otlp.mjs", "audit.mjs", "example.json"):
            entry = ZipInfo("trace-token-check/" + name, (2026, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            archive.writestr(entry, Path(name).read_text(encoding="utf8"))
