"""Create one demo company in a local Crona API and verify the eight reports."""
import datetime as dt
import json
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen

API = f"http://127.0.0.1:{int(os.getenv('APP_PORT', '8080'))}/api"
DAY = dt.date(2026, 12, 7)
MOSCOW = dt.timezone(dt.timedelta(hours=3))


def call(path, body=None):
    headers = {"Content-Type": "application/json"}
    if os.getenv("CRONA_DEMO_KEY"):
        headers["Authorization"] = "Bearer " + os.environ["CRONA_DEMO_KEY"]
    data = None if body is None else json.dumps(body).encode()
    try:
        with urlopen(Request(API + path, data=data, headers=headers), timeout=12) as res:
            return json.load(res)
    except HTTPError as exc:
        raise SystemExit(f"{exc.code} {path} — {exc.read().decode()}") from exc


def cafe_data():
    receipts, shifts, counts, service = [], [], [], []
    for week in range(8, -1, -1):
        day = DAY - dt.timedelta(weeks=week)
        start = dt.datetime.combine(day, dt.time(11), MOSCOW)
        shifts.append(dict(cashier_id="a", starts_at=start.isoformat(),
                           ends_at=(start + dt.timedelta(hours=3)).isoformat()))
        for offset, volume in enumerate([2, 13 - week, 3]):
            hour = start + dt.timedelta(hours=offset)
            counts.append(dict(source_id="gate", external_id=hour.isoformat(),
                               observed_at=hour.isoformat(), visitors=2 * volume))
            for i in range(volume):
                order = f"pos/{day}/{hour.hour}/{i}"
                began = hour + dt.timedelta(minutes=4 * i)
                end = began + dt.timedelta(seconds=210 if offset == 1 else 90)
                service.append(dict(receipt_id=order, started_at=began.isoformat(),
                                    queued_at=(began - dt.timedelta(seconds=30)).isoformat(),
                                    finished_at=end.isoformat()))
                receipts.append(dict(external_id=order, sold_at=end.isoformat(),
                                     amount_kopecks=28000,
                                     items=[dict(product_id="latte", name="Латте", quantity=1)]))
    return {
        "cashier-shifts": shifts,
        "visitors": counts,
        "service": service,
        "receipts": receipts,
        "recipes": [dict(product_id="latte", effective_on="2026-01-01", ingredients=[
            dict(ingredient_id="milk", quantity=200, unit="ml"),
            dict(ingredient_id="beans", quantity=18, unit="g")])],
        "stock": [
            dict(ingredient_id="milk", name="Молоко", stock_date=str(DAY), unit="ml",
                 on_hand=800, reserve=200, pack_size=1000, pack_price_kopecks=9500),
            dict(ingredient_id="beans", name="Кофе", stock_date=str(DAY), unit="g",
                 on_hand=500, reserve=50, pack_size=250, pack_price_kopecks=55000)],
        "metrics": [dict(source_id="meter", metric="energy", unit="kWh",
                         observed_at=f"{DAY - dt.timedelta(days=i)}T18:00:00+03:00",
                         value=18 if i else 35) for i in range(8)],
    }


def main():
    company = call("/businesses", {"name": "Кафе у парка · демо"})
    path = "/businesses/" + company["id"]
    print(f"Демонстрационная компания {company['id']} · {DAY}")
    for source, rows in cafe_data().items():
        url = f"{path}/imports/{source}"
        first, retry = call(url, rows), call(url, rows)
        if first["inserted"] != len(rows) or retry["duplicates"] != len(rows):
            raise SystemExit(f"Проверьте повторную загрузку {source}")

    def report(name):
        return call(f"{path}/analytics/{name}?date={DAY}")

    ops = report("operations")
    staff = report("staffing-recommendations")["hourly"][12]
    pilot = report("pilot")["days"][-1]["hourly"][12]
    plan = report("purchasing")
    anomaly = report("metrics")["metrics"][0]
    checks = [
        report("daily")["receipt_count"] == ops["matched_receipts"] == 18,
        report("menu")["dishes"][0]["units_sold"] == 18,
        report("cashier-workload")["hourly"][12]["receipts_per_cashier"] == 13,
        ops["visitors"] == 36 and ops["visitor_peak_hours"] == [12],
        ops["over_target"] == 13 and ops["mean_wait_seconds"] == 30,
        staff["recommended_cashiers"] == 4 and staff["additional_cashiers"] == 3,
        pilot["median_wait_seconds"] == 30 and pilot["wait_samples"] == 13,
        plan["products"][0]["model"] == "ridge_trend",
        plan["status"] == "ready" and plan["total_cost_kopecks"] == 28500,
        anomaly["anomaly"] == "high",
    ]
    if not all(checks):
        raise SystemExit(f"Расхождение в проверках {checks}")
    print(f"{ops['visitors']} посетителей, {ops['receipts']} чеков, {ops['revenue_kopecks']/100:.2f} ₽")
    print(f"12:00–13:00 МСК · нужно кассиров {staff['recommended_cashiers']}, добавить {staff['additional_cashiers']}")
    print(f"Заказов дольше 3 минут — {ops['over_target']}")
    print(f"Прогноз порций латте — {plan['products'][0]['portions']}")
    for line in plan["ingredients"]:
        print(f"{line['name']} — купить {line['packs']} уп. по {line['pack_size']} {line['unit']}")
    print(f"Закупка на {plan['total_cost_kopecks']/100:.2f} ₽")
    print(f"Энергопотребление выше обычного, {anomaly['mean']} вместо {anomaly['baseline_mean']} кВт·ч")
    print(f"{API}{path}/analytics/operations?date={DAY}")


if __name__ == "__main__":
    main()
