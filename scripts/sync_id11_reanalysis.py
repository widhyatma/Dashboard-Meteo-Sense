#!/usr/bin/env python3
"""
sync_id11_reanalysis.py
Publisher Data Reanalisis (GEE ERA5-Land + GPM IMERG V07 · EQM) resolusi 30-menit
dari SQLite lokal (Meteo-Sense-Administrator) ke koleksi tunggal Cloud Firestore
`reanalysis_monthly/{YYYY-MM}` (+ `_catalog`) serta menandai `devices/id-11`
sebagai `nodeType: "reanalysis"` (`hiddenFromDashboard: True`).

Data 1-menit tidak pernah diunggah ke Firebase dan node Reanalisis tidak lagi
dipublikasikan ke RTDB `/auto_weather_stat/id-11` agar RTDB khusus sensor IoT fisik.

Penggunaan:
  # Sinkronisasi bulan berjalan
  python sync_id11_reanalysis.py

  # Sinkronisasi bulan tertentu
  python sync_id11_reanalysis.py --months 2026-11 2026-12

  # Publish seluruh arsip (2020-sekarang)
  python sync_id11_reanalysis.py --all
"""

import argparse
import datetime
import json
import os
import sys

ADMIN_PY_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "Meteo-Sense-Administrator", "python_backend")
)
if ADMIN_PY_ROOT not in sys.path:
    sys.path.insert(0, ADMIN_PY_ROOT)

from core.reanalysis_builder import Id11ReanalysisBuilder  # noqa: E402


def main():
    parser = argparse.ArgumentParser(
        description="Publish Reanalisis Kebumen 30-menit ke Firestore reanalysis_monthly"
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Publish seluruh bulan tersedia di SQLite Clean ID-11",
    )
    parser.add_argument(
        "--months",
        nargs="+",
        default=None,
        help="Daftar bulan YYYY-MM tertentu untuk diunggah (default: bulan ini & bulan lalu)",
    )
    args = parser.parse_args()

    months = None
    if not args.all:
        if args.months:
            months = args.months
        else:
            now_utc = datetime.datetime.now(datetime.timezone.utc)
            prev_month_dt = now_utc.replace(day=1) - datetime.timedelta(days=1)
            months = [prev_month_dt.strftime("%Y-%m"), now_utc.strftime("%Y-%m")]

    builder = Id11ReanalysisBuilder()
    result = builder.publish_to_firestore_monthly(
        months=months,
        update_device_role=True,
        progress_cb=lambda pct, msg: print(f"[{pct:5.1f}%] {msg}"),
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
