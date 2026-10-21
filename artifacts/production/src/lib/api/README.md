# API boundary

The foundation page is deliberately independent of API/database availability.
It does not fetch records or imply that operational services are ready.

`index.ts` exposes the existing generated health request for future integration
and diagnostics; it does not add an endpoint or run a request on import.

For an authorized future feature:

1. Define its contract in `lib/api-spec/openapi.yaml`, retaining the `Api` title.
2. Run `pnpm --filter @workspace/api-spec run codegen`.
3. Implement the handler in `artifacts/api-server/src/routes`, using
   `@workspace/api-zod`.
4. Consume generated functions/hooks from `@workspace/api-client-react` through
   this boundary. Never import directly from another artifact's source.
5. Add loading and failure states when data fetching is actually introduced.

The client already targets same-origin `/api/...` through the shared proxy.
This is the API artifact's path, not a route under the frontend's base path.
Do not configure a localhost URL, a Vite proxy, or a frontend base-path prefix
for these calls. Keep frontend navigation relative to the Wouter base instead.

## Member 3 Raw Materials & Suppliers

The separate `/raw-materials/*` UI uses generated `*RawMaterial*`,
`*RawSupplier*`, and `*RawReceipt*` bindings for `/api/raw-materials/*`.
Contracts are added through `lib/api-spec/raw-materials.yaml`; existing
Traceability operations and feature implementations are not reused or changed.
Receipt selections carry register UUIDs, never names as identity. See
`docs/raw-materials.md` for permissions, migration gates and verification.
