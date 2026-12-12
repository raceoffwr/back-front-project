import json
import unittest

from adapters import convert


class AdapterTests(unittest.TestCase):
    def test_receipt(self):
        entry = dict(dateTime=1735725600, fiscalDriveNumber="00123", fiscalDocumentNumber=42,
                     operationType=1, totalSum=30000, buyerPhoneOrAddress="private",
                     items=[dict(name="Латте", quantity=1.0), dict(name="Латте", quantity=2)])
        src = dict(ticket=dict(document=dict(receipt=entry)))
        kind, data = convert("fiscal", json.dumps(src).encode(), {"Латте": "latte"})
        self.assertEqual(kind, "receipts")
        self.assertEqual(data[0]["external_id"], "fn/00123/42")
        self.assertEqual(data[0]["items"], [dict(product_id="latte", name="Латте", quantity=3)])
        self.assertNotIn("private", str(data))
        entry["items"][0]["quantity"] = 0.1
        with self.assertRaises(ValueError):
            convert("fiscal", json.dumps(src).encode(), {})
        entry["operationType"] = 2
        with self.assertRaises(ValueError):
            convert("fiscal", json.dumps(src).encode(), {})

    def test_inventory(self):
        raw = "Дата;Код;Наименование;Ед;Остаток;Резерв;Упаковка;Цена\n07.12.2026;milk;Молоко;л;0,8;0,2;1;95,50"
        _, data = convert("inventory", raw.encode("cp1251"), {})
        self.assertEqual(data[0]["pack_price_kopecks"], 9550)
        self.assertEqual(data[0]["on_hand"], 800)

    def test_counter(self):
        raw = "Вход;Событие;Время;Вошли\nmain;42;07.12.2026 10:00:00;0"
        _, data = convert("counter", raw.encode(), {})
        self.assertEqual(data[0]["observed_at"], "2026-12-07T10:00:00+03:00")
        self.assertEqual(data[0]["visitors"], 0)
