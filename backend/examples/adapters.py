"""Normalize external exports locally. Only allow-listed fields reach Crona."""
import csv
import datetime as dt
import hashlib
import io
import json
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo

MOSCOW = ZoneInfo("Europe/Moscow")


def whole(value, field, scale=1):
    try:
        number = Decimal(str(value).strip().replace(",", ".")) * scale
        if number.is_finite() and number == number.to_integral_value() and 0 <= number <= 2147483647:
            return int(number)
    except InvalidOperation:
        pass
    raise ValueError(f"{field} — требуется целое неотрицательное количество в базовых единицах")


def timestamp(value):
    if isinstance(value, int) and not isinstance(value, bool):
        return dt.datetime.fromtimestamp(value, dt.timezone.utc).isoformat()
    raw = str(value).strip()
    if len(raw) < 16:
        raise ValueError("Укажите дату и время события")
    try:
        moment = dt.datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        moment = dt.datetime.strptime(raw, "%d.%m.%Y %H:%M:%S")
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=MOSCOW)
    return moment.isoformat()


def fiscal(entry, products):
    if not isinstance(entry, dict):
        raise ValueError("Нужен объект чека")
    if "ticket" in entry:
        entry = entry["ticket"]["document"]
    receipt = entry.get("receipt", entry)
    if receipt["operationType"] != 1:
        raise ValueError("Поддерживаются только продажи. Возвраты и коррекции требуют сверки")
    drive, doc = str(receipt["fiscalDriveNumber"]), str(receipt["fiscalDocumentNumber"])
    if not drive.isdigit() or not doc.isdigit():
        raise ValueError("Проверьте номер ФН и фискального документа")
    items = {}
    for item in receipt["items"]:
        name = " ".join(item["name"].split())
        if not name:
            raise ValueError("Отсутствует название позиции")
        product = products.get(name, "pos-" + hashlib.sha256(name.casefold().encode()).hexdigest()[:24])
        qty = whole(item["quantity"], "quantity")
        if not qty:
            raise ValueError("Нулевое количество позиции")
        line = items.setdefault(product, dict(product_id=product, name=name, quantity=0))
        line["quantity"] += qty
    if not items:
        raise ValueError("Отсутствуют позиции чека")
    return dict(external_id=f"fn/{drive}/{doc}", sold_at=timestamp(receipt["dateTime"]),
                amount_kopecks=whole(receipt["totalSum"], "totalSum"), items=list(items.values()))


def convert(source, data, products):
    if source == "fiscal":
        objects = json.loads(data.decode("utf-8-sig"), parse_float=Decimal)
        if not isinstance(objects, list):
            objects = [objects]
        return "receipts", [fiscal(obj, products) for obj in objects]

    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1251")
    rows = csv.DictReader(io.StringIO(text), delimiter=";", strict=True)
    if not rows.fieldnames or len(set(rows.fieldnames)) != len(rows.fieldnames):
        raise ValueError("Проверьте заголовок CSV")
    result = []
    for row in rows:
        if None in row or None in row.values():
            raise ValueError(f"Строка {rows.line_num} — неверное число столбцов")
        if source == "counter":
            result.append(dict(source_id=row["Вход"], external_id=row["Событие"],
                               observed_at=timestamp(row["Время"]), visitors=whole(row["Вошли"], "Вошли")))
        elif source == "inventory":
            unit, factor = {"кг": ("g", 1000), "г": ("g", 1), "мл": ("ml", 1),
                            "л": ("ml", 1000), "шт": ("pcs", 1)}[row["Ед"].strip().lower().rstrip(".")]
            date = dt.datetime.strptime(row["Дата"], "%d.%m.%Y").date()
            price = row.get("Цена", "").strip()
            result.append(dict(stock_date=date.isoformat(), ingredient_id=row["Код"], name=row["Наименование"],
                               unit=unit, on_hand=whole(row["Остаток"], "Остаток", factor),
                               reserve=whole(row.get("Резерв") or 0, "Резерв", factor),
                               pack_size=whole(row["Упаковка"], "Упаковка", factor),
                               pack_price_kopecks=whole(price, "Цена", 100) if price else None))
        else:
            raise ValueError("Неизвестный тип выгрузки")
        if len(result) > 5000:
            raise ValueError("Разделите файл на пакеты по 5 000 записей")
    return ("visitors" if source == "counter" else "stock"), result
