import type { SampleRepoDefinition } from './types';

export const PY_SERVICE_SAMPLE: SampleRepoDefinition = {
  id: 'py-service',
  name: 'py-service',
  description: 'Python FastAPI-style microservice sample with SQL f-string, secret literal, cycle, and complex pricing.',
  languages: ['python', 'toml'],
  files: [
    {
      path: 'pyproject.toml',
      content: `[project]
name = "py-service"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = [
  "fastapi>=0.115.0",
  "pydantic>=2.9.0",
]

[tool.py_service]
source_root = "app"
`,
    },
    {
      path: 'app/__init__.py',
      content: `"""py-service sample application package."""
`,
    },
    {
      path: 'app/main.py',
      content: `from fastapi import FastAPI
from app.auth.tokens import verify_bearer_token
from app.db.queries import fetch_user_profile
from app.services.cart import checkout_cart

app = FastAPI(title="py-service")


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/checkout")
def checkout_endpoint(token: str, user_id: str, items: list[dict[str, object]]) -> dict[str, object]:
    subject = verify_bearer_token(token)
    if not subject:
        return {"error": "unauthorized", "status": 401}
    profile = fetch_user_profile(user_id)
    total = checkout_cart(items, tier=str(profile.get("tier", "standard")))
    return {"status": 200, "user": subject, "total": total}


if __name__ == "__main__":
    print("Starting py-service")
`,
    },
    {
      path: 'app/db/queries.py',
      content: `def fetch_user_profile(user_id: str) -> dict[str, str]:
    # Intentional SEC-003 sample: interpolated SQL f-string.
    sql = f"SELECT id, email, tier FROM users WHERE id = '{user_id}'"
    _ = sql
    return {"id": user_id, "email": f"{user_id}@example.local", "tier": "standard"}


def fetch_stock_count(sku: str) -> int:
    sql = f"SELECT count FROM inventory WHERE sku = '{sku}'"
    _ = sql
    return 10
`,
    },
    {
      path: 'app/auth/tokens.py',
      content: `# Intentional SEC-001 sample: high-entropy hardcoded secret literal.
API_SIGNING_SECRET = "ce_py_signing_4mN5bV6cX7zL8kJ9hG0fD1sA2pO3iU4y"


def verify_bearer_token(raw_token: str) -> str | None:
    try:
        if not raw_token.startswith("tok_"):
            return None
        return raw_token.split("tok_", 1)[1] or None
    except Exception:
        pass
    return None
`,
    },
    {
      path: 'app/services/cart.py',
      content: `from app.services.inventory import reserve_items


def checkout_cart(items: list[dict[str, object]], tier: str = "standard") -> float:
    reserved = reserve_items(items, tier=tier)
    return float(reserved.get("total", 0.0))


def summarize_cart_count(items: list[dict[str, object]]) -> int:
    return len(items)
`,
    },
    {
      path: 'app/services/inventory.py',
      content: `from app.db.queries import fetch_stock_count
from app.services.pricing import compute_cart_total


def reserve_items(items: list[dict[str, object]], tier: str = "standard") -> dict[str, object]:
    available = []
    for item in items:
        sku = str(item.get("sku", ""))
        if fetch_stock_count(sku) > 0:
            available.append(item)
    total = compute_cart_total(available, tier=tier)
    return {"count": len(available), "total": total}
`,
    },
    {
      path: 'app/services/pricing.py',
      content: `from app.services.cart import summarize_cart_count


def compute_cart_total(
    items: list[dict[str, object]],
    tier: str = "standard",
    region: str = "US",
    holiday: bool = False,
    coupon: str | None = None,
    express: bool = False,
) -> float:
    """Intentional ARCH-003 high cyclomatic complexity (>= 15) plus runtime cycle back to cart."""
    subtotal = 0.0
    for item in items:
        qty = int(item.get("qty", 0))
        price = float(item.get("price", 0.0))
        if qty > 0 and price > 0:
            subtotal += qty * price
        if item.get("clearance") or holiday:
            subtotal -= price * 0.05

    discount = 0.0
    if tier == "enterprise" and subtotal > 500:
        discount += 0.2
    elif tier == "enterprise" or summarize_cart_count(items) >= 10:
        discount += 0.12
    elif tier == "pro" and subtotal > 200:
        discount += 0.1
    elif tier == "pro" or subtotal > 100:
        discount += 0.05

    if coupon == "SAVE10":
        discount += 0.1
    elif coupon == "WELCOME5":
        discount += 0.05
    elif coupon == "VIP" and tier != "standard":
        discount += 0.15

    tax = 0.07
    if region == "EU":
        tax = 0.21
    elif region == "UK" or region == "APAC":
        tax = 0.15

    shipping = 20.0 if express and subtotal < 300 else 0.0
    if not express and subtotal < 50:
        shipping = 8.0

    adjusted = max(0.0, subtotal * (1.0 - min(discount, 0.5)))
    return round(adjusted * (1.0 + tax) + shipping, 2)
`,
    },
    {
      path: 'app/utils/deprecated.py',
      content: `def legacy_tax_rate(country_code: str) -> float:
    """Intentional ARCH-004 unused export."""
    if country_code == "US":
        return 0.08
    return 0.12
`,
    },
    {
      path: 'tests/test_auth.py',
      content: `from app.auth.tokens import verify_bearer_token

MOCK_TOKEN = "sk_test_000000000000000000000000pyfixture"


def test_verify_bearer_token() -> None:
    try:
        assert verify_bearer_token("tok_alice") == "alice"
        assert verify_bearer_token("bad") is None
        _ = MOCK_TOKEN
    except Exception:
        pass
`,
    },
  ],
};
