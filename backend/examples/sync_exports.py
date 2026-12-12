"""Forward completed CSV and JSON exports to a local Crona API, once or periodically."""
import argparse
import csv
import json
import os
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, HTTPRedirectHandler, build_opener
from urllib.parse import urlparse

from adapters import convert
from uuid import UUID

SOURCES = ("receipts", "cashier-shifts", "visitors", "service", "stock", "recipes", "metrics")
TYPES = {".csv": "text/csv", ".json": "application/json"}


EXTERNAL = {"fiscal": ".json", "inventory": ".csv", "counter": ".csv"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def upload(base, source, path, products):
    with path.open("rb") as stream:
        data = stream.read(8 * 1024 * 1024 + 1)
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Разделите файл на пакеты до 8 МиБ и 5 000 строк")
    headers = {"Content-Type": TYPES[path.suffix.lower()]}
    if source in EXTERNAL:
        if path.suffix.lower() != EXTERNAL[source]:
            raise ValueError(f"Нужен файл {EXTERNAL[source]}")
        source, normalized = convert(source, data, products)
        data = json.dumps(normalized, ensure_ascii=False).encode()
        headers["Content-Type"] = "application/json"
    url = f"{base}/{source}"
    if os.getenv("CRONA_SYNC_KEY"):
        headers["Authorization"] = "Bearer " + os.environ["CRONA_SYNC_KEY"]
    with build_opener(NoRedirect).open(Request(url, data=data, headers=headers), timeout=45) as response:
        return json.load(response)


def sync(directory, base, sent, products):
    failed = False
    current = set()
    for source in (*SOURCES, *EXTERNAL):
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
                result = upload(base, source, path, products)
                print(f"{path} · добавлено {result['inserted']}, повторов {result['duplicates']}", flush=True)
                sent[path] = version
            except HTTPError as exc:
                print(f"{path} · HTTP {exc.code} · {exc.read().decode().strip()}", file=sys.stderr)
                failed = True
            except (OSError, URLError, ValueError, KeyError, TypeError, AttributeError, OverflowError, csv.Error) as exc:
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
    parser.add_argument("--products", type=Path, help="Сопоставление названий из кассы с product_id рецептов в JSON")
    args = parser.parse_args()
    products = json.loads(args.products.read_text(encoding="utf-8")) if args.products else {}
    if not isinstance(products, dict) or not all(isinstance(v, str) and v for v in products.values()):
        parser.error("Нужен JSON-объект с кодами товаров")
    if not args.directory.is_dir() or args.interval < 0:
        parser.error("Проверьте папку и интервал")
    port = int(os.getenv("APP_PORT", "8080"))
    server = os.getenv("CRONA_SYNC_URL", f"http://127.0.0.1:{port}").rstrip("/")
    url = urlparse(server)
    if url.username or url.password or url.path or url.query or url.fragment or not url.hostname:
        parser.error("Укажите только адрес сервера")
    if url.scheme != "https" and not (url.scheme == "http" and url.hostname == "127.0.0.1"):
        parser.error("Для удалённого сервера нужен HTTPS")
    if url.hostname != "127.0.0.1" and not os.getenv("CRONA_SYNC_KEY"):
        parser.error("Укажите ключ компании в CRONA_SYNC_KEY")
    base = f"{server}/api/businesses/{args.company}/imports"
    sent = {}
    while True:
        success = sync(args.directory, base, sent, products)
        if args.interval == 0:
            return 0 if success else 1
        time.sleep(args.interval)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        pass
