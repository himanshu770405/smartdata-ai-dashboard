-- High-scale relational schema & PLpgSQL helper for 1M+ row analytics
CREATE TABLE IF NOT EXISTS dim_sellers (
    seller_id TEXT PRIMARY KEY,
    seller_city TEXT NOT NULL,
    seller_state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_customers (
    customer_id TEXT PRIMARY KEY,
    customer_city TEXT NOT NULL,
    customer_state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fact_orders (
    order_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES dim_customers(customer_id),
    order_status TEXT NOT NULL,
    order_date DATE
);

CREATE TABLE IF NOT EXISTS fact_order_items (
    order_item_id BIGSERIAL PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES fact_orders(order_id),
    seller_id TEXT NOT NULL REFERENCES dim_sellers(seller_id),
    product_category TEXT NOT NULL,
    price NUMERIC(12, 2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sellers_city ON dim_sellers(seller_city);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON fact_orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_items_order ON fact_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_seller ON fact_order_items(seller_id);
CREATE INDEX IF NOT EXISTS idx_items_category ON fact_order_items(product_category);

-- PLpgSQL function: cross-filter summary when a seller_city is selected
CREATE OR REPLACE FUNCTION fn_crossfilter_by_city(p_city TEXT)
RETURNS TABLE (
    selected_city TEXT,
    matching_sellers BIGINT,
    matching_orders BIGINT,
    matching_items BIGINT,
    total_revenue NUMERIC(14, 2),
    top_category TEXT
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    WITH filtered_items AS (
        SELECT
            s.seller_city,
            s.seller_id,
            oi.order_id,
            oi.product_category,
            oi.price
        FROM fact_order_items oi
        JOIN dim_sellers s ON oi.seller_id = s.seller_id
        WHERE (p_city IS NULL OR p_city = '' OR LOWER(s.seller_city) = LOWER(p_city))
    ),
    top_cat AS (
        SELECT fi.product_category
        FROM filtered_items fi
        GROUP BY fi.product_category
        ORDER BY SUM(fi.price) DESC
        LIMIT 1
    )
    SELECT
        COALESCE(NULLIF(p_city, ''), 'ALL_CITIES') AS selected_city,
        COUNT(DISTINCT fi.seller_id)::BIGINT AS matching_sellers,
        COUNT(DISTINCT fi.order_id)::BIGINT AS matching_orders,
        COUNT(*)::BIGINT AS matching_items,
        COALESCE(SUM(fi.price), 0)::NUMERIC(14, 2) AS total_revenue,
        COALESCE((SELECT product_category FROM top_cat), 'N/A') AS top_category
    FROM filtered_items fi;
END;
$$;
