# Tejokaya Jewellery API

Express 5 + MongoDB (Mongoose). Node 20+.

## Run locally
```
npm install
cp .env.example .env     # optional: without MONGODB_URI a temporary in-memory DB is used
npm run dev              # http://localhost:5050
npm test                 # every endpoint, against a throwaway database
```

With a real database: set `MONGODB_URI` in `.env`, then `npm run seed` loads
`data/products.json` and creates the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

## Endpoints
Logged-in routes need `Authorization: Bearer <token>` (from register/login).

| Area | Endpoints |
|---|---|
| Health | `GET /api/health` |
| Products | `GET /api/products?category=&material=&minPrice=&maxPrice=&q=&sort=featured\|price-asc\|price-desc\|newest\|rating&page=&limit=` (total in `X-Total-Count`), `GET /api/products/:id` |
| Collections | `GET /api/categories` (with piece counts) |
| Account | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `PATCH /api/auth/me` |
| Cart 🔒 | `GET /api/cart`, `PUT /api/cart[?merge=true]`, `POST /api/cart/items`, `PATCH /api/cart/items/:productId`, `DELETE /api/cart/items/:productId`, `DELETE /api/cart` |
| Wishlist 🔒 | `GET /api/wishlist`, `POST /api/wishlist/:productId`, `DELETE /api/wishlist/:productId` |
| Addresses 🔒 | `GET /api/addresses`, `POST /api/addresses`, `PATCH /api/addresses/:id`, `DELETE /api/addresses/:id` |
| Orders 🔒 | `POST /api/orders` (prices worked out on the server; cash on delivery), `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` |
| Admin 🔒 | `POST /api/admin/products`, `PATCH /api/admin/products/:id`, `DELETE /api/admin/products/:id`, `GET /api/admin/orders?status=`, `PATCH /api/admin/orders/:id`, `GET /api/admin/stats` |

## Deploy (Render)
`render.yaml` describes the service: in Render choose **New + → Blueprint** and
pick this repo, then fill in `MONGODB_URI`, `CORS_ORIGIN`, `ADMIN_EMAIL` and
`ADMIN_PASSWORD`. `JWT_SECRET` is generated for you. After the first deploy, run
`npm run seed` locally with the Atlas `MONGODB_URI` to load the products.
