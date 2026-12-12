"""Forward completed CSV and JSON exports to a local Crona API, once or periodically."""
import argparse
import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID

SOURCES = ("receipts", "cashier-shifts", "visitors", "service", "stock", "recipes", "metrics")
TYPES = {".csv": "text/csv", ".json": "application/json"}


def upload(url, path):
    with path.open("rb") as stream:
        data = stream.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Разделите файл на пакеты до 8 МиБ и 5 000 строк")
    headers = {"Content-Type": TYPES[path.suffix.lower()]}
    if os.getenv("CRONA_SYNC_KEY"):
        headers["Authorization"] = "Bearer " + os.environ["CRONA_SYNC_KEY"]
    with urlopen(Request(url, data=data, headers=headers), timeout=15) as response:
        return json.load(response)


def sync(directory, base, sent):
    failed = False
    current = set()
    for source in SOURCES:
        folder = directory / source
        if not folder.is_dir() or folder.is_symlink():
            continue
        for path in sorted(folder.iterdir()):
            if path.suffix.lower() not in TYPES or path.is_symlink() or not path.is_file():
                continue
            current.add(path)
            try:
                stat = path.stat()
                version = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
                if sent.get(path) == version:
                    continue
                result = upload(f"{base}/{source}", path)
                print(f"{path} · добавлено {result['inserted']}, повторов {result['duplicates']}", flush=True)
                sent[path] = version
            except HTTPError as exc:
                print(f"{path} · HTTP {exc.code} · {exc.read().decode().strip()}", file=sys.stderr)
                failed = True
            except (OSError, URLError, ValueError, KeyError) as exc:
                print(f"{path} · {exc}", file=sys.stderr)
                failed = True
    for old in sent.keys() - current:
        del sent[old]
    return not failed


def main():
    parser = argparse.ArgumentParser(description="Синхронизация папки выгрузок с локальной Crona")
    parser.add_argument("company", type=UUID, help="UUID компании")
    parser.add_argument("directory", type=Path, help="Папка с подпапками по типам импорта")
    parser.add_argument("--interval", type=int, default=0, help="Период опроса в секундах, 0 для разового запуска")
    args = parser.parse_args()
    if not args.directory.is_dir() or args.interval < 0:
        parser.error("Проверьте папку и интервал")
    port = int(os.getenv("APP_PORT", "8080"))
    base = f"http://127.0.0.1:{port}/api/businesses/{args.company}/imports"
    sent = {}
    while True:
        success = sync(args.directory, base, sent)
        if args.interval == 0:
            return 0 if success else 1
        time.sleep(args.interval)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
