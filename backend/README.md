# Бэкенд Crona

К существующему реестру компаний подключён приём оплаченных чеков. На этих данных API считает дневную выручку и определяет, в какой час касса провела больше всего покупок. Для пилота суммы задаются в рублях с точностью до копейки, календарный день определяется по Москве.

## Локальный запуск

Из корня репозитория запустите PostgreSQL 16 через Docker Compose. Для API потребуется Go версии, указанной в `go.mod`.

```sh
cd backend
cp .env.example .env
docker compose up -d db
```

Команда ниже проверяет готовность PostgreSQL. Когда она выведет `accepting connections`, примените миграции по порядку. Для существующей базы примените только новые миграции. Миграция 000003 добавляет состав чеков, а 000004 создаёт таблицу смен кассиров.

```sh
docker compose exec -T db pg_isready -h 127.0.0.1 -U crona_user -d crona_db
```

```sh
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U crona_user -d crona_db < migrations/000001_create_businesses_table.up.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U crona_user -d crona_db < migrations/000002_create_receipts_table.up.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U crona_user -d crona_db < migrations/000003_add_receipt_items.up.sql
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U crona_user -d crona_db < migrations/000004_create_cashier_shifts.up.sql
go run ./cmd/api
```

## От чека до отчёта

В другом терминале создайте тестовое кафе. Если компания уже есть, её ID можно взять из ответа `GET /api/businesses`.

```sh
API=http://localhost:8080/api
curl -sS -X POST "$API/businesses" -H 'Content-Type: application/json' \
  -d '{"name":"Кафе у парка"}'
```

Подставьте полученный UUID компании и отправьте чек на 350 рублей.

```sh
BUSINESS_ID='вставьте-uuid-компании'
curl -i -X POST "$API/businesses/$BUSINESS_ID/receipts" \
  -H 'Content-Type: application/json' \
  -d '{"external_id":"kassa-1/735","sold_at":"2026-12-09T14:15:00+03:00","amount_kopecks":35000}'
```

- `external_id` — уникальный идентификатор чека внутри компании, до 128 байт. Если номера повторяются на разных кассах или в разных сменах, включите в идентификатор кассу и смену.
- `sold_at` — время продажи в RFC 3339 с часовым поясом. Сервер сохраняет момент с точностью до микросекунды и возвращает его в UTC.
- `amount_kopecks` — целое число от 1 до 2 147 483 647. Первая версия учитывает оплаченные продажи.

Новый чек получает статус `201`. Повтор с тем же идентификатором, моментом, суммой и составом возвращает `200` и учитывается в сводке один раз. Если момент, сумма или состав отличаются, сервер возвращает `409` и сохраняет исходный чек.

```sh
curl -sS "$API/businesses/$BUSINESS_ID/analytics/daily?date=2026-12-09"
```

Для новой компании с одним чеком из примера ответ будет таким.

```json
{
  "date": "2026-12-09",
  "timezone": "Europe/Moscow",
  "receipt_count": 1,
  "revenue_kopecks": 35000,
  "peak_hour": 14,
  "peak_hour_receipts": 1
}
```

`peak_hour: 14` обозначает интервал с 14:00 до 15:00 по Москве. При равном количестве чеков выбирается самый ранний из пиковых часов. За день без продаж суммы и счётчики равны нулю, а `peak_hour` равен `null`. Для неизвестной компании оба маршрута возвращают `404`, для некорректного UUID, чека или даты — `400`.

## Тесты

В каталоге `backend` команда `go test ./...` проверяет обработку некорректных запросов. Чтобы выполнить интеграционные тесты, передайте строку подключения к тестовой базе со всеми миграциями. Тесты создают временные компании и удаляют их после проверки.

```sh
TEST_DATABASE_URL='postgres://crona_user:crona_password@localhost:5432/crona_db?sslmode=disable' go test -count=1 -v ./...
```

## Популярные блюда

Касса может включить в чек массив `items`. Для каждой позиции передайте стабильный в рамках компании `product_id` (до 128 байт), название `name` (до 256 байт) и количество порций `quantity` (положительное целое, до 2 147 483 647). В одном чеке допускается до 100 разных позиций. Если гость взял две порции одного блюда, передайте одну позицию с `quantity: 2`. При повторной отправке порядок позиций может отличаться.

В примере используются `API` и `BUSINESS_ID` из раздела «От чека до отчёта». Для пробы отправьте чек с двумя латте за 10 декабря и запросите отчёт за ту же дату.

```sh
curl -sS -X POST "$API/businesses/$BUSINESS_ID/receipts" \
  -H 'Content-Type: application/json' \
  -d '{"external_id":"kassa-1/736","sold_at":"2026-12-10T10:15:00+03:00","amount_kopecks":60000,"items":[{"product_id":"latte","name":"Латте","quantity":2}]}'
curl -sS "$API/businesses/$BUSINESS_ID/analytics/menu?date=2026-12-10"
```

Если за этот день в кафе был только чек из примера, ответ будет таким.

```json
{
  "date": "2026-12-10",
  "timezone": "Europe/Moscow",
  "receipt_count": 1,
  "receipts_with_items": 1,
  "dishes": [
    {"product_id": "latte", "name": "Латте", "units_sold": 2, "receipt_count": 1}
  ]
}
```

В `dishes` входят до десяти блюд по числу проданных порций. При равенстве они упорядочены по `product_id`. Если название менялось, отображается последнее из чеков за этот день. Поле `receipt_count` внутри блюда показывает, в скольких чеках оно встречалось.

На верхнем уровне `receipt_count` включает все чеки за день, а `receipts_with_items` — чеки с известным составом. Старые чеки по-прежнему входят в выручку. Если состав неизвестен у всех чеков, `dishes` будет пустым массивом.

## Нагрузка на кассиров

Передайте интервалы работы на кассе через `POST /api/businesses/{id}/cashier-shifts`. Используйте стабильный в рамках компании `cashier_id` (до 128 байт) и время в RFC 3339 с часовым поясом. Например, первый кассир работал с 09:00 до 11:00, а второй вышел в 10:30.

```sh
curl -sS -X POST "$API/businesses/$BUSINESS_ID/cashier-shifts" \
  -H 'Content-Type: application/json' \
  -d '{"cashier_id":"cashier-1","starts_at":"2026-12-10T09:00:00+03:00","ends_at":"2026-12-10T11:00:00+03:00"}'
curl -sS -X POST "$API/businesses/$BUSINESS_ID/cashier-shifts" \
  -H 'Content-Type: application/json' \
  -d '{"cashier_id":"cashier-2","starts_at":"2026-12-10T10:30:00+03:00","ends_at":"2026-12-10T11:00:00+03:00"}'
curl -sS "$API/businesses/$BUSINESS_ID/analytics/cashier-workload?date=2026-12-10"
```

Ответ содержит `date`, `timezone` и массив `hourly` из 24 элементов в порядке от 0 до 23 по Москве. Если с 10:00 до 11:00 компания пробила шесть чеков, элемент `hourly[10]` выглядит так.

```json
{
  "hour": 10,
  "receipt_count": 6,
  "cashier_count": 2,
  "cashier_hours": 1.5,
  "receipts_per_cashier": 3,
  "receipts_per_cashier_hour": 4
}
```

- `receipt_count` включает все чеки компании за час. `cashier_count` — число разных сотрудников, работавших на кассе хотя бы часть этого часа.
- `receipts_per_cashier` — среднее по команде за час. Для примера выше это 6 / 2 = 3 чека на сотрудника.
- `cashier_hours` — сумма времени работы кассиров в этом часе. `receipts_per_cashier_hour` учитывает продолжительность смен. В примере это 6 / (1 + 0,5) = 4 чека на человеко-час.
- Если смена есть, а чеков нет, обе средние равны нулю. При отсутствии зарегистрированных смен обе средние равны `null`, а число чеков остаётся видимым.

Начало смены включается в интервал, окончание исключается. Ночные смены распределяются по соответствующим дням и часам. Пересекающиеся интервалы одного кассира учитываются один раз, перерывы между интервалами исключаются. Создание возвращает `201`, повтор той же смены — `200`, другое время окончания при тех же кассире и начале — `409`.
