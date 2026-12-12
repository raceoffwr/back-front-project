package repository

import (
	"context"
	"errors"
	"maps"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/raceoffwr/back-front-project/backend/internal/models"
)

var ErrPurchaseOverflow = errors.New("Суммарный расход или стоимость превышает диапазон расчёта")

const purchaseWeeks = 8

type soldProduct struct {
	name     string
	quantity int64
}
type dailyMenu map[string]soldProduct

// A missing date has no receipts. A nil menu means at least one receipt
// had no item breakdown, so the entire day is excluded from training.
func readMenus(ctx context.Context, tx pgx.Tx, id string, dates []string) (map[string]dailyMenu, error) {
	rows, err := tx.Query(ctx, `
 SELECT d.day, item.product_id,
        (array_agg(item.name ORDER BY sold_at DESC,external_id DESC))[1],
        sum(item.quantity)
 FROM unnest($2::text[]) AS d(day)
 JOIN receipts ON business_id=$1
      AND sold_at >= d.day::date::timestamp AT TIME ZONE $3
      AND sold_at < (d.day::date+1)::timestamp AT TIME ZONE $3
 LEFT JOIN LATERAL jsonb_to_recordset(items) AS item(product_id text, name text, quantity integer) ON true
 GROUP BY d.day,item.product_id`, id, dates, cashierTimezone)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	menus := make(map[string]dailyMenu)
	for rows.Next() {
		var day string
		var product, name *string
		var quantity *int64
		if err := rows.Scan(&day, &product, &name, &quantity); err != nil {
			return nil, err
		}
		if product == nil {
			menus[day] = nil
			continue
		}
		if _, exists := menus[day]; !exists {
			menus[day] = dailyMenu{}
		}
		if menus[day] != nil {
			menus[day][*product] = soldProduct{*name, *quantity}
		}
	}
	return menus, rows.Err()
}

func readSupplies(ctx context.Context, tx pgx.Tx, id, date string, products []string) (map[string][]models.Ingredient, map[string]models.Stock, error) {
	rows, err := tx.Query(ctx, `
 SELECT DISTINCT ON(product_id) product_id,ingredients
 FROM recipes WHERE business_id=$1 AND product_id=ANY($2::text[]) AND effective_on<=$3::date
 ORDER BY product_id,effective_on DESC`, id, products, date)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	recipes := map[string][]models.Ingredient{}
	for rows.Next() {
		var product string
		var ingredients []models.Ingredient
		if err := rows.Scan(&product, &ingredients); err != nil {
			return nil, nil, err
		}
		recipes[product] = ingredients
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	stockRows, err := tx.Query(ctx, `
 SELECT ingredient_id,name,unit,on_hand,reserve,pack_size,pack_price_kopecks
 FROM opening_stock WHERE business_id=$1 AND stock_date=$2::date`, id, date)
	if err != nil {
		return nil, nil, err
	}
	defer stockRows.Close()
	stock := map[string]models.Stock{}
	for stockRows.Next() {
		var s models.Stock
		if err := stockRows.Scan(&s.IngredientID, &s.Name, &s.Unit, &s.OnHand, &s.Reserve, &s.PackSize, &s.PackPrice); err != nil {
			return nil, nil, err
		}
		stock[s.IngredientID] = s
	}
	return recipes, stock, stockRows.Err()
}

func (s *SalesRepository) Purchasing(ctx context.Context, id, date string) (models.PurchasePlan, error) {
	plan := models.PurchasePlan{Date: date, Timezone: cashierTimezone, Status: "insufficient_history",
		HistoryDates: []string{}, IncompleteDates: []string{}, NoSalesDates: []string{},
		Products: []models.ProductForecast{}, Ingredients: []models.PurchaseLine{},
		MissingStock: []string{}, MissingRecipes: []string{}, UnitConflicts: []string{}}
	target, err := time.Parse(time.DateOnly, date)
	if err != nil {
		return plan, err
	}
	zone, err := time.LoadLocation(cashierTimezone)
	if err != nil {
		return plan, err
	}
	y, m, d := time.Now().In(zone).Date()
	dates := previousWeekdays(target, time.Date(y, m, d, 0, 0, 0, 0, time.UTC), purchaseWeeks)
	tx, err := s.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return plan, err
	}
	defer tx.Rollback(context.Background())
	var exists bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM businesses WHERE id=$1)", id).Scan(&exists); err != nil {
		return plan, err
	}
	if !exists {
		return plan, ErrBusinessNotFound
	}
	menus, err := readMenus(ctx, tx, id, dates)
	if err != nil {
		return plan, err
	}
	names := map[string]string{}
	slices.Reverse(dates)
	for _, day := range dates {
		menu, ok := menus[day]
		switch {
		case !ok:
			plan.NoSalesDates = append(plan.NoSalesDates, day)
		case menu == nil:
			plan.IncompleteDates = append(plan.IncompleteDates, day)
		default:
			plan.HistoryDates = append(plan.HistoryDates, day)
			for product, sold := range menu {
				names[product] = sold.name
			}
		}
	}
	if len(plan.HistoryDates) < minObservedDays {
		return plan, nil
	}
	products := slices.Sorted(maps.Keys(names))
	recipes, stock, err := readSupplies(ctx, tx, id, date, products)
	if err != nil {
		return plan, err
	}
	if err := tx.Commit(ctx); err != nil {
		return plan, err
	}

	for _, product := range products {
		samples := make([]demandSample, 0, len(plan.HistoryDates))
		for _, day := range plan.HistoryDates {
			t, _ := time.Parse(time.DateOnly, day)
			week := float64(t.Unix()-target.Unix()) / (7 * 86400)
			samples = append(samples, demandSample{week, float64(menus[day][product].quantity)})
		}
		f := forecast(samples)
		f.ProductID, f.Name = product, names[product]
		plan.Products = append(plan.Products, f)
	}
	err = buildPurchaseLines(&plan, recipes, stock)
	return plan, err
}

// All quantities are integer base units. Never combine grams with millilitres
// or assume an unknown opening balance is zero.
func buildPurchaseLines(plan *models.PurchasePlan, recipes map[string][]models.Ingredient, stock map[string]models.Stock) error {
	required := map[string]int64{}
	units := map[string]string{}
	conflicts := map[string]bool{}
	for _, p := range plan.Products {
		if p.Portions == 0 {
			continue
		}
		ingredients, ok := recipes[p.ProductID]
		if !ok {
			plan.MissingRecipes = append(plan.MissingRecipes, p.ProductID)
			continue
		}
		for _, i := range ingredients {
			id := i.IngredientID
			if u := units[id]; u != "" && u != i.Unit {
				conflicts[id] = true
				continue
			}
			units[id] = i.Unit
			if p.Portions > (math.MaxInt64-required[id])/int64(i.Quantity) {
				return ErrPurchaseOverflow
			}
			required[id] += p.Portions * int64(i.Quantity)
		}
	}
	// Include stock-only lines when the reserve itself needs replenishing.
	for id, s := range stock {
		if _, used := required[id]; !used && *s.OnHand < s.Reserve {
			required[id] = 0
		}
	}
	var total int64
	priced := true
	for _, id := range slices.Sorted(maps.Keys(required)) {
		s, ok := stock[id]
		if conflicts[id] || (ok && units[id] != "" && units[id] != s.Unit) {
			plan.UnitConflicts = append(plan.UnitConflicts, id)
			continue
		}
		if !ok {
			plan.MissingStock = append(plan.MissingStock, id)
			continue
		}
		line := models.PurchaseLine{IngredientID: id, Name: s.Name, Unit: s.Unit, Required: required[id], OnHand: *s.OnHand,
			Reserve: s.Reserve, PackSize: s.PackSize, PackPrice: s.PackPrice}
		if line.Required > math.MaxInt64-int64(s.Reserve) {
			return ErrPurchaseOverflow
		}
		line.Deficit = max(0, line.Required+int64(s.Reserve)-int64(*s.OnHand))
		if line.Deficit > 0 {
			line.Packs = 1 + (line.Deficit-1)/int64(s.PackSize)
		}
		if line.Packs == 0 || s.PackPrice != nil {
			cost := int64(0)
			if line.Packs > 0 {
				if int64(*s.PackPrice) > (math.MaxInt64-total)/line.Packs {
					return ErrPurchaseOverflow
				}
				cost = line.Packs * int64(*s.PackPrice)
			}
			line.Cost = &cost
			total += cost
		} else {
			priced = false
		}
		plan.Ingredients = append(plan.Ingredients, line)
	}
	plan.Status = "ready"
	if len(plan.MissingRecipes)+len(plan.MissingStock)+len(plan.UnitConflicts) > 0 {
		plan.Status = "partial"
	} else if priced {
		plan.TotalCost = &total
	}
	return nil
}
