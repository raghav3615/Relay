# Relay

Generate a typed **TypeScript or Python SDK** from OpenAPI 3.0/3.1 (JSON or YAML) or structured Markdown. Each ZIP includes the client, models, authentication handlers, HTTP integration tests, and a usage guide.

## Quick start

Use Node.js 22.18 or later.

```sh
npm ci
npm start
```

Open [Relay](http://127.0.0.1:4173), paste or upload your API docs, choose a language, and click **Generate SDK**. Review the files and download the ZIP. Local mode processes documents in your browser without an API key.

## CLI

Replace `api.yaml` with your document path. Choose a new output directory for each run.

```sh
npm run generate -- api.yaml -l typescript -o output/ts-sdk
npm run generate -- api.yaml -l python -o output/py-sdk
```

Relay reads authentication requirements from the spec. It supports Basic, bearer tokens, and API keys in headers or query parameters. For OAuth, supply an access token.

## Test a generated SDK

Run `npm test` for TypeScript or `python -m unittest -v` for Python 3.11+ from the extracted SDK directory. Tests use a temporary local HTTP server and synthetic credentials.

## Deploy

| Target | Configuration |
| --- | --- |
| Vercel (static) | Select **Other**, build with `npm run build`, and set the output directory to `dist/public`. Browser generation only. |
| Docker | Run `docker compose up --build -d --wait` and open [localhost:8080](http://127.0.0.1:8080). |
| Node.js | Run `npm ci --include=dev` and `npm run build`. Set `NODE_ENV=production` and start `node dist/server.mjs`. |

## Optional AI extraction

For unstructured docs, copy [.env.example](.env.example) to `.env`, set `RELAY_AI_KEY`, and restart the Node service. Select **Local mode → Enable AI extraction**. This sends the document to the configured provider. Remove secrets first and review the extracted `openapi.json`.

Hosted AI requires Node.js or Docker. Set `RELAY_PUBLIC_ORIGIN` to the exact HTTPS origin and `RELAY_ACCESS_TOKEN` to a separate random token of at least 32 characters.
