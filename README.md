<div align="center">

<img src="docs/images/nautilus.png" alt="Nautilus" width="100%" />

A spatial knowledge workspace. Prompts become connected cards and typed graphs on an infinite canvas.

![Python](https://img.shields.io/badge/Python-3.12-0f766e?style=flat-square&logo=python&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-0f766e?style=flat-square&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.111-0f766e?style=flat-square&logo=fastapi&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-0f766e?style=flat-square&logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/License-GPL--3.0-0f766e?style=flat-square)

[Install](#install) · [Features](#features) · [Comparison](#comparison) · [Backend](#backend) · [Flowchart](#flowchart-mode) · [Converge](#converge-mode) · [Interface](#interface) · [API](#api-reference) · [Contributors](#contributors)

</div>

<h1>
  Nautilus
  <a href="https://nautilus-us.duckdns.org">
    <img align="right" src="docs/images/nautilus-site.svg" alt="Nautilus Live Site" height="30" />
  </a>
</h1>

**Chat is linear. Knowledge is not.**

Nautilus is a spatial knowledge workspace for turning prompts into connected ideas. Each prompt becomes a structured card or a typed graph on an infinite canvas, and related ideas are linked with a label and a written reason. The result is a board that shows how a topic fits together instead of a transcript that hides it.

## What Nautilus does

- **Generate.** A prompt becomes a knowledge card in Converge, or a typed flowchart with labeled edges.
- **Connect.** New cards are compared with the whole board across nine embedded fields. Accepted pairs become links with a label and an explanation.
- **Shape.** Cards stay on an infinite canvas where they can be moved, grouped, annotated, drawn over and exported.

The two modes share one board and one persistence layer, so a flowchart and a set of knowledge cards can live in the same workspace.

## Features

| Feature | Detail |
|---|---|
| Two generation modes | Flowchart for processes and decisions, Converge for concepts and references |
| Knowledge cards | One topic per card, with markdown bodies, tables, code, Mermaid and images |
| Drawing board | Freehand pen, shapes, sticky notes, text headings, images and area frames |
| Automatic links | Nine-field similarity links related cards and writes a label and reason for each |
| Personalization | Rate any link 0 to 100 from the canvas; after a configurable batch the nine field weights refit with NNLS |
| Board library | Multiple boards per visitor, searchable in the sidebar and persisted server side |
| Export | A fitted board PNG or a high resolution capture of the full canvas |
| Command palette | Keyboard access to every canvas action from one searchable menu |

## Comparison

Obsidian Canvas, Notion and chat assistants each solve part of the problem. Nautilus automates the part they leave to the user: deciding what connects to what.

| Capability | Nautilus | Obsidian Canvas | Notion | Chat assistants |
|---|:---:|:---:|:---:|:---:|
| Prompt to structured card or graph | Yes, automatic | No, manual | Partial, page draft | Partial, linear thread |
| Builds links between ideas | Yes, scored automatically | No, manual | No | No |
| Explains each connection | Yes, label and reason | No | No | No |
| Adapts to user judgment | Yes, weights refit from ratings | No | No | No |
| Self-hosted and open source | Yes, GPL-3.0 | Yes | No | No |
| Model cost profile | Local similarity, LLM only on accepted links | n/a | Cloud subscription | Per message |

Obsidian Canvas is an excellent local vault and a strong choice for hand written notes. The difference is ownership of the graph. Obsidian gives you a canvas and asks you to draw every edge. Nautilus generates the cards, proposes the edges, explains each one, and learns from your ratings. It is an automation layer above the vault, not a replacement for it.

Notion is stronger as a document database, and chat assistants are faster for one-off answers. Neither keeps a persistent graph of explained relationships, which is the part Nautilus is built around.

## Backend

The backend is a FastAPI service in `backend/`. Pydantic models validate every boundary, and the work is split into focused modules: routes in `main.py`, model transport in `openrouter.py`, prompt construction in `llm.py`, embeddings and scoring in `embedding.py`, calibration in `calibration.py`, and storage in `database.py`.

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 18, "rankSpacing": 22, "padding": 6}, "themeVariables": {"fontSize": "12px"}}}%%
flowchart TD
    P["Prompt"] --> M{"Mode"}

    M -- Flowchart --> D["Decider Flash<br/>topology + typed edges"]
    D --> N["Nemotron<br/>node text"]

    M -- Converge --> C["Nemotron<br/>nine-field card"]
    C --> E["Nine MiniLM embeddings<br/>384 dims per field"]
    E --> S["Weighted cosine<br/>against every card"]
    S --> Q{"score >= 0.40?"}
    Q -- yes --> L["Nemotron<br/>label + reason"]

    N --> DB[("Cards, vectors, links<br/>SQLite or Postgres")]
    Q -- no --> DB
    L --> DB

    DB --> UI["React Flow canvas"]
    UI --> R["Rating 0 to 100"]
    R --> W["NNLS weight refit"]
    W --> S

    classDef model fill:#eef2ff,stroke:#6366f1,color:#1e1b4b
    classDef store fill:#ecfdf5,stroke:#10b981,color:#064e3b
    classDef ui fill:#fff7ed,stroke:#f97316,color:#7c2d12
    class D,N,C,L model
    class DB store
    class UI,R,W ui
```

**Request lifecycle**

1. The browser sends `X-Visitor-Id`, a UUID generated once and kept in `localStorage`. Every query is scoped to that visitor.
2. A per visitor lock serializes generation, so two tabs cannot create duplicate cards for the same prompt.
3. A fresh prompt is checked against the generation cache before any model call. Cards, their nine embeddings and the accepted links are written in one transaction.
4. Links are scored locally against every existing card. The language model is called only for pairs that pass the similarity threshold.

**Data model**

| Table | Purpose |
|---|---|
| `cards` | Visible card text and structured data as JSON |
| `card_embeddings` | One vector per field, `vector(384)` in Postgres and JSON text in SQLite |
| `links` | Scored pairs, field scores, label, reason and boundary flag |
| `ratings` | 0 to 100 feedback with the field scores of the rated pair |
| `user_weights` | Learned field weights, blend state and rating count |
| `boards` | Board name, icon and the node and edge document |
| `generation_cache` | Model output keyed by action, layout, thinking flag and prompt |

**Model roles**

| Role | Default model | Work |
|---|---|---|
| Topology | `perplexity/pplx-decider-flash-v1.3:free` | Chooses the flowchart shape and its typed edges |
| Text | `nvidia/nemotron-3.5-lightning:free` | Cards, flowchart bodies, chat replies and path explanations |
| Reasoning | `nvidia/nemotron-3.5-super-vl:free` | Thinking mode for denser, more technical output |

The decision and text roles are fixed by design, and each is overridable from `.env`. If the decision model is unavailable, a local keyword planner picks the topology. If Torch is not installed, a deterministic 384 dimension hashing embedder keeps the app runnable with its own similarity threshold.

**Storage and runtime**

- SQLite is the default. PostgreSQL 16 with pgvector is supported for Docker and production.
- Schema changes run through checksummed migrations instead of ad hoc `ALTER` statements.
- Generated text is cached in the database with a TTL and a row cap, so it survives restarts and cannot grow without bound.
- Boards are mirrored to `localStorage` for fast loads and written to the server through a debounced `PUT /boards/{id}`. The server stays authoritative.
- The image proxy fetches remote pictures as same-origin bytes and keeps a small in-memory cache.

## Flowchart mode

A flowchart prompt becomes a typed graph instead of a paragraph. The planner chooses a chain for a process, a tree for a hierarchy, branches for causes, or a loop for a feedback cycle. The writer fills every node body, and the planner labels each edge with its relationship. The frontend applies the chosen direction and spacing, renders the labeled edges, and explains an edge when it is selected.

<img src="docs/images/flowchart.png" alt="A Nautilus flowchart with a root card, branches and labeled edges" width="100%" />

1. The decision model returns the topology and the edge labels.
2. The text model writes every node body.
3. The canvas lays out the graph vertically or horizontally, using the spacing from Settings.

A prompt sent to a populated board receives the existing cards as context, so a new graph extends the board instead of replacing it. Chat replies and kanban task lists use the same endpoint through an `action` field. Thinking mode swaps in the reasoning model for denser graphs.

## Converge mode

Converge is the knowledge mode and the core of the backend. Instead of asking a model whether A relates to B, Converge compares two cards across nine independent fields and explains only the links that survive the comparison.

<img src="docs/images/converge.png" alt="A Nautilus Converge board with knowledge cards, labeled links, a sticky note and a sketch" width="100%" />

### Card contract

Each card carries the text a reader sees plus nine fields that exist for comparison. Every field is embedded on its own and carries its own weight.

| Field | Default weight | What it captures |
|---|:---:|---|
| `corePrinciples` | **0.25** | The underlying principle |
| `mechanism` | **0.25** | The causal chain A to B to C |
| `formalStructure` | **0.15** | The abstract shape: loop, decay, threshold, hierarchy |
| `problemPatterns` | 0.10 | The kind of problem the idea solves |
| `applications` | 0.10 | Where the idea is used |
| `constraints` | 0.05 | Limits and boundary conditions |
| `examples` | 0.04 | Closest, most widespread examples |
| `misconceptions` | 0.03 | Common mistakes |
| `analogy` | 0.03 | The intuitive mental model |

### Embeddings and scoring

Each field becomes its own normalized vector with `all-MiniLM-L6-v2` (384 dimensions), so a card is nine vectors instead of one. A single vector cannot tell two ideas that share a mechanism but differ in examples.

```text
score(A, B) = sum_i w_i * cos(A_i, B_i)
```

Pairs are compared against every existing card. At or above 0.40 the pair becomes a link. Its caption comes from wording the two cards genuinely share, falling back to the field that dominated the score, and the written reason names the field that carried the match. Links between 0.40 and 0.55 are stored as boundary links: real enough to draw and uncertain enough that the rating flow asks about them first.

This is the cost model that keeps large boards affordable. Similarity runs locally, and text generation happens only for links that already exist, so a board with 200 cards does not trigger 19,900 model calls.

### Personalization

Every rating from 0 to 100 is stored with the field scores of that pair. After enough new ratings (default 20, configurable in Settings), the backend solves a non negative least squares problem:

```text
minimize ||X w - y||^2   subject to w >= 0
```

A handful of ratings can zero out a useful field, so the learned vector is blended with the defaults instead of replacing them:

```text
alpha  = min(0.8, ratings_at_last_fit / 40)
w_used = alpha * w_learned_normalized + (1 - alpha) * w_default
```

`GET /links` returns every link re-scored with the visitor's weights as `user_similarity`. `GET /links/candidates` lists unrated links that the model is least sure about.

## Interface

The canvas is the product, so the interface is treated as part of the system rather than a wrapper around it.

- Custom React Flow nodes cover knowledge cards, square sticky notes, text levels, images and area frames.
- Cards use a consistent glass surface, radius and type scale, and sticky notes keep a fixed readable font size as they grow.
- Edges are labeled bezier curves. Parallel links between the same pair are separated with a computed offset instead of stacking.
- The floating toolbar is grouped by task, and the command palette reaches every canvas action from one searchable menu.
- Motion keeps the board stable while content streams in, including layout transitions, node focus and toast feedback.
- Desktop and mobile share the same components, with a sidebar on desktop and compact controls on small screens.
- The star in the sidebar footer opens a rating panel listing the unrated links nearest the threshold, with a 0 to 100 slider and a refit progress bar.
- New links that land in the boundary band open a compact rating prompt, so the most uncertain pairs are judged first.
- Export runs at 2x, and the canvas is kept clean for captures with anchored toasts and hidden scrollbars.

## Tech stack

| Layer | Stack | Purpose |
|---|---|---|
| Frontend | React 18, TypeScript 5, Vite 5 | Canvas application and production build |
| Styling | Tailwind CSS 3, Radix, shadcn | Accessible components and consistent design system |
| Canvas | `@xyflow/react` 12, `framer-motion` | Nodes, edges, layout motion and viewport control |
| Markdown | `react-markdown`, `remark-gfm`, Mermaid | Card bodies, tables, code and diagrams |
| Drawing | `perfect-freehand` | Freehand strokes and annotations |
| Export | `html-to-image` | Board PNGs and full app captures at 2x |
| Backend | Python 3.12, FastAPI, Uvicorn, Pydantic | REST API, validation and per visitor orchestration |
| Embeddings | `sentence-transformers`, SciPy, NumPy | MiniLM vectors, weighted cosine and NNLS refits |
| Generation | OpenRouter | Decider Flash for topology, Nemotron for text |
| Storage | SQLite, PostgreSQL 16 with pgvector | Cards, vectors, links, ratings, boards and cache |
| Deployment | Docker, Docker Compose, Cloudflare Pages, Render | One container, or a free static frontend and API |

## Install

Requirements: Python 3.11 or newer, Node 18 or newer, and an [OpenRouter API key](https://openrouter.ai/settings/keys). Bun and Docker are optional.

```bash
git clone https://github.com/Tanay-s5/Nautilus.git
cd Nautilus
cp .env.example .env          # Windows: Copy-Item .env.example .env
# set OPENROUTER_API_KEY in .env
```

Backend (run from the `backend/` directory so its modules resolve):

```bash
cd backend
python -m venv .venv
source .venv/bin/activate     # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements-lite.txt
python -m uvicorn main:app --reload --port 8000
```

The backend reads `.env` from the repository root, so keep that file where it is. It starts with SQLite and the built-in hashing embedder, so no database server is needed. Check that it is up at `http://localhost:8000/health`.

Frontend, from the repository root:

```bash
bun install
bun run dev
```

Without Bun, install and start the frontend from its own folder:

```bash
cd frontend
npm install
npm run dev
```

The app runs at `http://localhost:8080`, the API at `http://localhost:8000`, and interactive docs at `http://localhost:8000/docs`. If the frontend cannot reach the API, create `frontend/.env` with `VITE_API_URL=http://localhost:8000`.

`requirements-lite.txt` covers SQLite and the hashing embedder, which is enough to run the app in about a minute. Install `requirements.txt` instead for PyTorch and the real MiniLM embeddings.

Docker Compose runs PostgreSQL with pgvector, the backend and the Vite app:

```bash
docker compose up --build
```

The single container builds the SPA, serves it from FastAPI and keeps the database in SQLite:

```bash
docker build -t nautilus .
docker run --rm -p 8000:8000 -e OPENROUTER_API_KEY=sk-or-... -v nautilus-data:/data nautilus
```

For a free public deployment, host the static frontend on Cloudflare Pages and the API on a Render free web service, with a free uptime monitor keeping the backend awake. The full walkthrough, including build commands, `VITE_API_URL`, `CORS_ORIGINS` and the keep-alive setup, is in [docs/DEPLOY.md](docs/DEPLOY.md).

## Configuration

All variables live in one `.env` file at the repository root.

| Variable | Required | Default | Purpose |
|---|:---:|---|---|
| `OPENROUTER_API_KEY` | **Yes** | none | Model access. Read only by the backend. |
| `OPENROUTER_TEXT_MODEL` | No | `nvidia/nemotron-3.5-lightning:free` | Writes cards, node bodies and explanations |
| `OPENROUTER_DECISION_MODEL` | No | `perplexity/pplx-decider-flash-v1.3:free` | Chooses flowchart topology |
| `OPENROUTER_REASONING_MODEL` | No | `nvidia/nemotron-3.5-super-vl:free` | Powers Thinking mode |
| `NAUTILUS_EMBEDDINGS` | No | auto | `minilm` or `hashing`; unset uses MiniLM when installed |
| `DATABASE_URL` | No | SQLite at `backend/data/nautilus.db` | Set a `postgresql://` URL for Postgres |
| `OWNER_DATABASE_URL` | Postgres only | none | Migration role connection |
| `APP_DB_PASSWORD` | Postgres only | none | Password for the least privilege app role |
| `POSTGRES_PASSWORD` | Compose only | none | Owner password for the database container |
| `CORS_ORIGINS` | No | `localhost:8080`, `localhost:5173` | Browser origins allowed to call the API |
| `VITE_API_URL` | No | dev: `http://localhost:8000`, prod: same origin | API base URL for the frontend |
| `PORT` | No | `8000` | Listening port in the single container image |

## API reference

| Method | Endpoint | What it does |
|:---:|---|---|
| `POST` | `/generate-card` | Prompt to card, embeddings and links in one call |
| `POST` | `/generate-flowchart` | Prompt to typed graph, or chat, kanban and task replies |
| `POST` | `/explain-path`, `/infer-link` | Explain a selected path or label a hand drawn link |
| `GET` / `DELETE` | `/cards`, `/card/{id}` | List or remove cards and their vectors |
| `GET` | `/links`, `/links/candidates` | Re-scored links, and the most uncertain unrated pairs |
| `POST` | `/rating` | Submit a 0 to 100 rating, may trigger a refit |
| `GET` | `/weights`, `/settings` | Current weights, refit counters and batch size |
| `PUT` | `/settings` | Change the refit batch size |
| `GET` / `PUT` / `DELETE` | `/boards`, `/boards/{id}` | List, load, save or delete boards |
| `DELETE` | `/canvas` | Clear cards, links and ratings, keep weights and settings |
| `GET` | `/image-proxy?url=...` | Fetch a remote picture as same origin bytes |
| `GET` | `/graph-ranking/evaluation` | Compare graph neighborhood and baseline MAE without changing ranking |
| `GET` | `/health`, `/ping` | AI and storage status |

Every request sends `X-Visitor-Id`, a UUID the browser generates once and keeps in `localStorage`. It scopes data to one visitor. It is an identifier, not authentication.

## Contributors

<table>
  <tr>
    <td width="110" align="center" valign="top">
      <a href="https://github.com/Tanay-s5">
        <img src="https://github.com/Tanay-s5.png?size=180" width="88" height="88" alt="Tanay S" />
      </a>
    </td>
    <td valign="top">
      <strong>Tanay S</strong> · <a href="https://github.com/Tanay-s5">@Tanay-s5</a><br />
      Converge backend. Designed the nine-field card model, field embeddings, weighted link scoring, boundary links, the rating API and the personalization pipeline.
    </td>
  </tr>
  <tr>
    <td width="110" align="center" valign="top">
      <a href="https://github.com/Thanas-R">
        <img src="https://github.com/Thanas-R.png?size=180" width="88" height="88" alt="Thanas R" />
      </a>
    </td>
    <td valign="top">
      <strong>Thanas R</strong> · <a href="https://github.com/Thanas-R">@Thanas-R</a><br />
      Full frontend and much of the backend. Built the canvas, interactions, persistence, generation APIs, deployment, Thinking mode, the rating panel, and the site's logic and math.
    </td>
  </tr>
</table>

<p align="center">
  <img src="https://ziadoua.github.io/m3-Markdown-Badges/badges/LicenceGPLv3/licencegplv32.svg" alt="GPLv3 License" />
</p>
