# Relay — API integration studio

Relay generates a TypeScript or Python SDK from REST API documentation. Use the browser studio to review code and download a ZIP, or run the same generator from the CLI. Each bundle includes typed methods and models, auth handlers, an HTTP transport, test fixtures, integration tests, and a README with an example call.

## Run locally

Use Node.js 22.18+ and npm. Python 3.11+ is needed to run Python output and the full development suite.

```sh
npm ci
npm start
```

Open [the studio](http://127.0.0.1:4173). The initial Orbit example is generated locally. Paste text, drag a file into the editor, or import a direct HTTPS URL with browser CORS access. Select a language and authentication strategy, then use **Generate integration** or Ctrl+Enter. Review **All files** and **View details** before downloading. **History** holds the last ten manual generations in memory until reload.

## CLI

```sh
npm run generate -- examples/orbit.yaml -l typescript -o output/my-orbit-client
npm run generate -- examples/weather.md -l python -o output/weather-py
npm run generate -- examples/catalog.json --auth apiKey --key-name X-Catalog-Key -o output/catalog
```

Choose a new directory for each run. Existing directories are never overwritten. The language defaults to TypeScript. Authentication defaults to the per-operation OpenAPI security requirements. Use `--auth bearer`, `--auth basic`, `--auth apiKey`, or `--auth none` to override every operation. Overridden credentials use the key `manual`.

## AI extraction

Local mode reads structured sources without sending them to a model. To convert unstructured documentation, copy [.env.example](.env.example) to `.env`, configure a provider, and restart the studio.

- For the default provider, set `OPENAI_API_KEY` and optionally `RELAY_AI_MODEL`.
- For another OpenAI-compatible service, set `RELAY_AI_URL` to the full chat completions endpoint and `RELAY_AI_MODEL` to the model name. If authentication is required, set `RELAY_AI_KEY`. Custom endpoints do not receive `OPENAI_API_KEY`. The provider must accept JSON object response mode.

Select **Local mode → Enable AI extraction** and generate, or run `npm run generate -- docs.txt --ai -l python -o output/my-sdk`. Only enable this for documents you can share with the provider. Remove secrets first. Generation sends the source to the configured model, which returns OpenAPI JSON. The same parser and code templates process that contract. Provider failures are surfaced as errors. Review `openapi.json` for omitted endpoints, invented fields, and inaccurate auth requirements. Clients generated from AI output require an explicit trusted base URL.

## Input coverage

- OpenAPI 3.0 and 3.1 in JSON or YAML. See [Orbit](examples/orbit.yaml) and [Catalog](examples/catalog.json).
- GET, HEAD, POST, PUT, PATCH, DELETE and OPTIONS. Scalar path, header and query parameters, repeated or comma-separated query arrays, and JSON payloads. Use the first declared global server or pass a base URL, including its version path.
- Local component schemas, objects, arrays, dictionaries, scalar enums, nullable fields, unions, and object composition. Python `allOf` merging expects objects with properties. Types describe the wire format. Clients do not enforce JSON Schema constraints at runtime.
- HTTP bearer and Basic, header and query API keys, anonymous endpoints, combined and alternative security requirements. OAuth2 and OpenID Connect use an access token provided by the caller. Token acquisition and refresh are external. You can pass a callable that returns a current token.
- Structured Markdown follows the [weather example](examples/weather.md). Put `## GET /path/{id}` on its own line. Use `Query: limit (integer), term (string) required`, and `Request:` or `Response 200:` followed by inline JSON or a fenced JSON example. Types are inferred from sample values, taking the first array element and treating observed object fields as required. Review the generated contract.
- Source limit of 1 MB, 200 operations and 500 component schemas. AI extraction accepts up to 90,000 characters. External references, file uploads as API payloads, cookie auth, streaming, webhooks and per-operation server URLs are outside this generator's scope.

## Verify a downloaded integration

Extract the ZIP. Run the commands from its root.

| Target | Integration tests | Optional static checks |
| --- | --- | --- |
| TypeScript | `npm test` | `npm install` then `npm run check` |
| Python | `python -m unittest -v` | `pyright sdk` |

The generated tests start temporary loopback servers and send actual HTTP requests through the SDK. They check method, path encoding, query, headers, credentials, JSON body, success and failure handling. The test suite uses synthetic data and never contacts the documented API. It cannot establish live provider compatibility. Review the generated README and configure credentials in your application before trying a staging endpoint.

## Development

`npm test` generates clients from JSON, YAML, Markdown and a mixed-auth contract, type-checks with TypeScript and Pyright, and runs the generated suites. It also exercises the CLI, local HTTP service, input failures and model adapter with a simulated provider. Set `PYTHON` to a Python executable if `python` is unavailable. `npm run dev` restarts the server on code changes.

The local HTTP service binds to loopback. `POST /api/generate` accepts JSON with `source`, `language`, `auth`, `apiKeyName` and `ai`. Only `source` is required. It returns a filename-to-content map under `files`, plus endpoint summaries and warnings. `GET /api/status` reports AI availability. The studio keeps credentials on the server and constructs ZIP files in the browser. Do not expose this local development service to the public internet.
