# CommandFlow

CommandFlow is a browser-based chatbot and pattern-recognition demo. It shows how a user message can be matched with regular expressions, interpreted by Gemini when needed, normalized to a registered command, and processed by a deterministic finite automaton (DFA). The UI displays the recognition result and DFA state transitions.

> **Demo only:** balance, ticket booking, payments, order tracking, and support responses are simulated. They do not access real financial accounts or external booking, payment, or order systems.

## Features

- Chat interface with quick-command buttons and multi-turn demo flows.
- Regex recognition that handles exact and common command phrasings without requiring Gemini.
- Optional Gemini intent classification for unmatched or ambiguous input.
- Intent validation against the registered command list before processing.
- DFA visualization with a character-by-character transition trace.
- Regex playground, registered-command table, and recognition analytics.
- MongoDB-backed conversation and analytics storage, with in-memory fallback when MongoDB is unavailable.
- Bounded Gemini retries, timeout cancellation, structured JSON responses, and graceful failure handling.

## Requirements

- Node.js 20 or later
- npm
- MongoDB is optional; without an available MongoDB connection, the app uses in-memory storage.
- A Gemini API key is optional; without one, regex-recognized commands continue to work and unmatched input receives a fallback response.

## Setup

From the project directory, install dependencies and create a local environment file:

```powershell
npm install
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env` instead of `Copy-Item`.

Edit `.env` as needed:

```dotenv
PORT=5500
MONGODB_URI=mongodb://127.0.0.1:27017/commandflow
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

- Set `MONGODB_URI` to a local or hosted MongoDB connection string to persist conversations and analytics.
- Set `GEMINI_API_KEY` to enable Gemini-assisted recognition. The key is used only by the backend; do not put it in frontend files.
- `GEMINI_MODEL` selects the Gemini Developer API model. The default is `gemini-3.5-flash-lite`.

Local `.env` files, private key files, and `node_modules` are ignored by Git. `.env.example` is safe to commit because its API key is blank. Keep real credentials in `.env` and never commit them.

## Run

Start the application:

```sh
npm start
```

For development with automatic server restarts:

```sh
npm run dev
```

Open [http://127.0.0.1:5500](http://127.0.0.1:5500) (or the configured `PORT`). The server binds to loopback by default.

Run the test suite:

```sh
npm test
```

## Try the demo

Examples of registered commands:

| Command | Demo behavior |
| --- | --- |
| `check balance` | Displays a simulated balance |
| `book a ticket` | Collects a departure city, destination, and travel date |
| `show result` | Displays a simulated exam result |
| `cancel order` | Asks for confirmation of a simulated cancellation |
| `track order` | Looks up demo IDs such as `ORD1234` or `ORD5678` |
| `pay bill` | Records a simulated payment amount |
| `contact support` | Displays demo support information |
| `help` | Lists available commands |

The regex playground and automaton panel can also be used independently of the chat.

## Recognition flow

1. The backend evaluates the input against registered Regex command patterns.
2. A confident Regex match skips Gemini. Active multi-turn flows also skip command recognition while collecting an answer.
3. If Regex does not recognize the input or finds multiple distinct command candidates, the backend may request a structured JSON intent from Gemini.
4. The returned intent is validated against the command registry. Gemini does not execute database operations.
5. The canonical command is sent through the DFA, and its acceptance and genuine state transitions are returned to the frontend.
6. If Gemini is unavailable, times out, or returns an invalid response, the chatbot continues with a friendly fallback; it does not invent an intent.

Gemini requests have a 10-second per-attempt timeout, at most three total attempts, and a 34-second total retry budget. Transient errors use bounded exponential backoff with jitter and honor `Retry-After` when available. Backend logs include request latency, retry count, status, and failure reason without logging the API key or user message.

## HTTP API

All routes are served by the Express backend. JSON request bodies are expected for the POST routes.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/chat/session` | Create or load a conversation session |
| `POST` | `/api/chat/message` | Send a message; returns the bot response and recognition/DFA result |
| `POST` | `/api/chat/reset` | Clear the specified conversation |
| `POST` | `/api/recognize` | Run Regex/Gemini/DFA recognition without a chat turn |
| `GET` | `/api/commands` | List registered commands and patterns |
| `POST` | `/api/regex/test` | Test a Regex pattern against text |
| `GET` | `/api/analytics` | Return recognition analytics |

Example chat request:

```json
{
  "sessionId": "your-session-id",
  "input": "check balance"
}
```

`/api/chat/message` returns a `response`, `sessionId`, `currentState`, `messages`, and a `recognition` object containing `regexMatches`, Gemini status, the canonical command, and DFA processing details. Empty input returns HTTP 400. A concurrent message for the same session returns HTTP 409; separate sessions can proceed independently.

The API is rate-limited to 100 requests per minute. This project is intended as a local demo and does not include user authentication or production deployment hardening.

## Project layout

```text
app.js                       Browser UI behavior
automata.js                  DFA animation and pattern-table UI
index.html                   Application page
js/api.js                    Frontend API client and response validation
server.js                    Express server and middleware setup
server/routes/               Chat, recognition, and analytics endpoints
server/services/engine.js    Regex, Gemini, command registry, and DFA logic
server/services/store.js     MongoDB and in-memory persistence
server/models/               Mongoose conversation and analytics models
```
