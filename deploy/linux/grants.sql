REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO crona;
GRANT SELECT, INSERT ON businesses, receipts, cashier_shifts, visitor_counts, service_events,
   recipes, opening_stock, metric_points, import_history TO crona;
GRANT SELECT, INSERT, DELETE ON web_sessions TO crona;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO crona;
