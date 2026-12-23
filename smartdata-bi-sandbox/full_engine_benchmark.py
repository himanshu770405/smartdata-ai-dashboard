import random
import time
from engine import AdvancedRelationalEngine


def generate_1m_rows_dataset():
    cities = ["sao paulo", "curitiba", "rio de janeiro", "belo horizonte", "ribeirao preto", "guarulhos"]
    categories = ["electronics", "home_appliances", "fashion", "books", "beauty", "sports"]

    sellers = [
        {"seller_id": f"S_{i:04d}", "seller_city": cities[i % len(cities)], "seller_state": "SP"}
        for i in range(1, 2001)  # 2,000 sellers
    ]
    customers = [
        {"customer_id": f"C_{i:06d}", "customer_city": cities[(i * 3) % len(cities)]}
        for i in range(1, 100001)  # 100,000 customers
    ]
    orders = [
        {
            "order_id": f"O_{i:07d}",
            "customer_id": f"C_{(i % 100000) + 1:06d}",
            "status": "delivered" if i % 7 != 0 else "shipped",
        }
        for i in range(1, 500001)  # 500,000 orders
    ]
    # 1,000,000 order_items rows
    order_items = [
        {
            "order_item_id": i,
            "order_id": f"O_{(i % 500000) + 1:07d}",
            "seller_id": f"S_{(i % 2000) + 1:04d}",
            "product_category": categories[(i * 5) % len(categories)],
            "price": round(25.0 + (i % 97) * 13.5, 2),
        }
        for i in range(1, 1000001)
    ]
    return sellers, customers, orders, order_items


def main():
    t0 = time.perf_counter()
    sellers, customers, orders, order_items = generate_1m_rows_dataset()

    engine = AdvancedRelationalEngine()
    engine.ingest_rows("sellers", sellers, dedupe_keys=["seller_id"])
    engine.ingest_rows("customers", customers, dedupe_keys=["customer_id"])
    engine.ingest_rows("orders", orders, dedupe_keys=["order_id"])
    engine.ingest_rows("order_items", order_items)
    t_ingest = time.perf_counter() - t0

    t1 = time.perf_counter()
    edges = engine.discover_relationships()
    t_rel = time.perf_counter() - t1

    print(f"Ingested 1,602,000 total rows (1,000,000 order_items) in {t_ingest:.2f}s")
    print(f"Discovered {len(edges)} relationships in {t_rel*1000:.1f}ms:")
    for e in edges:
        print(f"  - {e.from_table}.{e.from_col} <-> {e.to_table}.{e.to_col} (overlap={e.overlap_ratio}, conf={e.confidence})")

    # Unfiltered baseline
    base = engine.compute_live_dashboard(metric_col="price", group_col="seller_city", group_table="sellers")
    print("\n[BASELINE - NO FILTER]")
    print("  Total Revenue:", base["headline_metric"]["filtered"])
    print("  Orders rows:", base["tables"]["orders"]["filtered_rows"], "| Order items:", base["tables"]["order_items"]["filtered_rows"])

    # Click / Cross-filter on 'ribeirao preto'
    t2 = time.perf_counter()
    engine.set_filters([{"table": "sellers", "column": "seller_city", "value": "ribeirao preto"}])
    filtered = engine.compute_live_dashboard(metric_col="price", group_col="seller_city", group_table="sellers")
    t_filter = (time.perf_counter() - t2) * 1000

    print(f"\n[CROSS-FILTERED BY seller_city = 'ribeirao preto'] (computed in {t_filter:.1f}ms)")
    print("  Fluctuated Revenue:", filtered["headline_metric"]["filtered"], f"({filtered['headline_metric']['share_pct']}% of total)")
    print("  Matching Sellers:", filtered["tables"]["sellers"]["filtered_rows"], "/", filtered["tables"]["sellers"]["total_rows"])
    print("  Matching Orders:", filtered["tables"]["orders"]["filtered_rows"], "/", filtered["tables"]["orders"]["total_rows"])
    print("  Matching Order Items:", filtered["tables"]["order_items"]["filtered_rows"], "/", filtered["tables"]["order_items"]["total_rows"])
    print("  Top City Breakdown after click:")
    for item in filtered["breakdown"][:6]:
        print(f"    * {item['label']}: {item['filtered']} filtered / {item['baseline']} baseline")


if __name__ == "__main__":
    main()
