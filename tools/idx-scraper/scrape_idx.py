import csv
import hashlib
import json
import re
from pathlib import Path
from typing import Any
from playwright.sync_api import Response, sync_playwright

URL = "https://www.idx.co.id/id/data-pasar/ringkasan-perdagangan/ringkasan-indeks"


def parse_id_number(text: str) -> float | None:
    cleaned = text.strip().replace("%", "")
    if not cleaned or cleaned == "-":
        return None
    cleaned = cleaned.replace(".", "").replace(",", ".")
    try:
        return float(cleaned)
    except ValueError:
        return None


def find_index_records(payload: Any) -> list[dict[str, Any]]:
    """Cari list of dicts yang menyerupai record indeks IDX di dalam JSON payload."""
    records: list[dict[str, Any]] = []
    target_keys = {"IndexCode", "KodeIndeks", "Previous", "Close", "High", "Low"}

    def walk(node: Any) -> None:
        if isinstance(node, list):
            dict_items = [x for x in node if isinstance(x, dict)]
            if dict_items and any(
                len(target_keys.intersection(d.keys())) >= 2 for d in dict_items
            ):
                records.extend(dict_items)
                return
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            for value in node.values():
                walk(value)

    walk(payload)
    return records


def scrape_idx_indices(output_dir: str = "output") -> list[dict[str, Any]]:
    out_path = Path(output_dir)
    api_dump_dir = out_path / "api_responses"
    out_path.mkdir(parents=True, exist_ok=True)
    api_dump_dir.mkdir(parents=True, exist_ok=True)

    captured_payloads: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    rows_data: list[dict[str, Any]] = []

    def on_response(response: Response) -> None:
        url = response.url
        if "idx.co.id" not in url:
            return

        content_type = (response.headers.get("content-type") or "").lower()
        resource_type = response.request.resource_type
        if "json" not in content_type and resource_type not in ("xhr", "fetch"):
            return

        try:
            body_text = response.text()
            data = json.loads(body_text)
        except Exception:
            return

        digest = hashlib.sha256(body_text.encode("utf-8")).hexdigest()[:12]
        if digest in seen_hashes:
            return
        seen_hashes.add(digest)

        records = find_index_records(data)
        entry = {
            "url": url,
            "status": response.status,
            "record_count": len(records),
            "data": data,
        }
        captured_payloads.append(entry)

        safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "_", url.split("?")[0])[-60:]
        dump_file = api_dump_dir / f"{len(captured_payloads):02d}_{safe_name}_{digest}.json"
        dump_file.write_text(
            json.dumps(entry, indent=2, ensure_ascii=False), encoding="utf-8"
        )

        if records:
            print(f"[API] Terdeteksi {len(records)} record indeks dari: {url}")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            locale="id-ID",
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/131.0.0.0 Safari/537.36"
            ),
        )
        page = context.new_page()
        page.set_default_timeout(30_000)

        page.on("response", on_response)

        page.goto(URL, wait_until="domcontentloaded")
        page.wait_for_selector("table tbody tr")

        initial_row_count = page.locator("table tbody tr").count()

        all_option = page.locator("select").first
        if all_option.count() > 0:
            try:
                all_option.select_option(label="All")
            except Exception:
                btn = page.get_by_role("button", name=re.compile(r"^All$", re.I))
                if btn.count() > 0:
                    btn.first.click()

        page.wait_for_timeout(3_000)

        timestamp_text = ""
        body_text = page.locator("body").inner_text()
        match = re.search(r"Tanggal:\s*([^\n]+)", body_text)
        if match:
            timestamp_text = match.group(1).strip()

        trs = page.locator("table tbody tr")
        current_row_count = trs.count()

        for i in range(current_row_count):
            cells = [c.inner_text().strip() for c in trs.nth(i).locator("td").all()]
            if len(cells) < 8:
                continue

            no_str, kode, prev_s, high_s, low_s, last_s, diff_s, pct_s = cells[:8]
            rows_data.append(
                {
                    "no": int(no_str) if no_str.isdigit() else i + 1,
                    "kode_indeks": kode,
                    "sebelumnya": parse_id_number(prev_s),
                    "tertinggi": parse_id_number(high_s),
                    "terendah": parse_id_number(low_s),
                    "terakhir": parse_id_number(last_s),
                    "selisih": parse_id_number(diff_s),
                    "persen_selisih": parse_id_number(pct_s),
                    "raw_cells": cells[:8],
                    "tanggal_idx": timestamp_text,
                    "source": "dom_table",
                }
            )

        browser.close()

    api_records_merged: list[dict[str, Any]] = []
    for item in captured_payloads:
        api_records_merged.extend(find_index_records(item["data"]))

    if current_row_count <= initial_row_count and len(api_records_merged) > current_row_count:
        print(
            f"[FALLBACK] Tabel tetap {current_row_count} baris; "
            f"memakai {len(api_records_merged)} record dari API."
        )
        rows_data = [
            {
                "no": idx + 1,
                "tanggal_idx": timestamp_text,
                "source": "api_json",
                **rec,
            }
            for idx, rec in enumerate(api_records_merged)
        ]

    manifest_path = out_path / "api_manifest.json"
    manifest_path.write_text(
        json.dumps(
            [
                {
                    "url": p_item["url"],
                    "status": p_item["status"],
                    "record_count": p_item["record_count"],
                }
                for p_item in captured_payloads
            ],
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    json_path = out_path / "idx_ringkasan_indeks.json"
    json_path.write_text(
        json.dumps(rows_data, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # Salin juga ke data/idx-indices.json agar langsung terbaca oleh idx-indeks.html
    app_data_path = Path(__file__).resolve().parent.parent.parent / "data" / "idx-indices.json"
    app_data_path.parent.mkdir(parents=True, exist_ok=True)
    app_data_path.write_text(
        json.dumps(
            {
                "updatedAt": timestamp_text,
                "source": "playwright_idx_scraper",
                "items": rows_data,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    csv_path = out_path / "idx_ringkasan_indeks.csv"
    if rows_data:
        fieldnames: list[str] = []
        for r in rows_data:
            for k in r.keys():
                if k != "raw_cells" and k not in fieldnames:
                    fieldnames.append(k)
        with csv_path.open("w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames, extrasaction="ignore")
            writer.writeheader()
            for r in rows_data:
                writer.writerow(r)

    print(f"Total JSON API tertangkap : {len(captured_payloads)}")
    print(f"Total baris tersimpan       : {len(rows_data)}")
    print(f"App Data JSON               : {app_data_path}")
    print(f"Manifest API                : {manifest_path}")
    print(f"JSON / CSV                  : {json_path} | {csv_path}")
    return rows_data


if __name__ == "__main__":
    scrape_idx_indices()
