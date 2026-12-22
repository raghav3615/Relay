# Weather API
Base URL: https://weather.example/v2
Authentication: API key in header X-API-Key

## GET /forecast/{city}
Query: days (integer), units (string)
Response 200:
```json
{"city": "London", "days": [{"high": 17.5, "rain": false}]}
```

## POST /alerts
Request:
```json
{"city": "London", "threshold": 25}
```
Response 201:
```json
{"id": "123", "active": true}
```
