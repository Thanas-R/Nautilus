// Client for the Nautilus backend (FastAPI + PostgreSQL + OpenRouter + sentence-transformers).
// See backend/main.py - card generation with auto-linking, flowchart generation,
// chat, manual-link inference and path explanations all live behind these calls.

export interface Card {
  title: string;

  // FRONT (collapsed card)
  previewSummary: string;
  previewBullets: string[];

  // BACK (expanded card)
  details: string;

  // LINKING DATA
  applications: string[];
  analogy: string;
  corePrinciples: string[];
  mechanism: string[];
  examples: string[];
  misconceptions: string[];
  constraints: string[];
  problemPatterns: string;
  formalStructure: string[];

  /** Optional direct image link chosen by the model. */
  imageUrl?: string;
  /** Optional lucide icon name (see lib/cardIcons.tsx). */
  icon?: string;
  /** Optional topic colour chosen by the model. */
  accent?: string;
  /** Presentation hint: cover | split | stack | gallery. */
  layout?: string;
  /** Card skin: glass | plain | outline | quote | film | compact. */
  cardStyle?: string;
}

export interface StoredCard {
  id: number;
  data: Card;
}

export interface LinkRecord {
  lid: string;
  card_a_id: number;
  card_b_id: number;
  similarity: number;
  field_scores: Record<string, number>;
  is_boundary: boolean;
  top3_fields: string[];
  short_label: string;
  reason: string;
  user_similarity?: number;
}

export interface GenerateCardResponse {
  card: StoredCard;
  links: LinkRecord[];
}

/* --- Personalization -------------------------------------------------------
   Every rating is stored with the field scores of the pair it judged. Once
   enough new ratings accumulate, the backend refits the nine field weights with
   non-negative least squares and blends them with the defaults. These calls
   read and update that state for the current visitor. */

export interface RatingResponse {
  message: string;
  /** True when this rating pushed the visitor over the refit batch size. */
  refit_triggered: boolean;
  ratings_until_next_refit: number;
}

export interface UserWeightsResponse {
  user: string;
  weights: Record<string, number>;
  is_personalized: boolean;
  total_ratings: number;
  ratings_until_next_refit: number;
  batch_size: number;
}

export interface NautilusSettings {
  /** New ratings needed before the personalized weights are recalculated. */
  batch_size: number;
}

/** Last weights response, cached so the rating panel and settings have numbers
 *  to show before the network call resolves. This is the only personalization
 *  state kept in the browser; the server stays authoritative. */
const WEIGHTS_CACHE_KEY = "nautilus-weights-cache";

export function getCachedWeights(): UserWeightsResponse | null {
  try {
    const raw = localStorage.getItem(WEIGHTS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as UserWeightsResponse) : null;
  } catch {
    return null;
  }
}

function cacheWeights(weights: UserWeightsResponse) {
  try {
    localStorage.setItem(WEIGHTS_CACHE_KEY, JSON.stringify(weights));
  } catch {
    // localStorage unavailable: the cache is best effort.
  }
}

/** Unrated links the default weights are least sure about, nearest the link
 *  threshold first. These are the most informative pairs to get a rating on. */
export async function getRatingCandidates(limit = 8): Promise<LinkRecord[]> {
  const res = await apiFetch(`/links/candidates?limit=${Math.max(1, Math.min(limit, 50))}`);
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

/** Record how related the visitor found a link, 0 to 100. May trigger a refit. */
export async function submitRating(lid: string, rating: number): Promise<RatingResponse> {
  const res = await apiFetch("/rating", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lid, rating: Math.max(0, Math.min(100, Math.round(rating))) }),
  });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

export async function getUserWeights(): Promise<UserWeightsResponse> {
  const res = await apiFetch("/weights");
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  const data = (await res.json()) as UserWeightsResponse;
  cacheWeights(data);
  return data;
}

export async function getSettings(): Promise<NautilusSettings> {
  const res = await apiFetch("/settings");
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

export async function updateSettings(patch: Partial<NautilusSettings>): Promise<NautilusSettings> {
  const res = await apiFetch("/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

export interface FlowchartNodeContext {
  id: string;
  type?: string;
  data?: Record<string, unknown>;
  position?: { x: number; y: number };
  width?: number;
  height?: number;
}

export interface FlowchartEdgeSpec {
  source: string;
  target: string;
  label?: string;
  explanation?: string;
  confidence?: number;
  sourceHandle?: string;
  targetHandle?: string;
}

export interface FlowchartConnection {
  newNodeId: string;
  existingNodeId: string;
  reason?: string;
  explanation?: string;
  confidence?: number;
}

export interface FlowchartGroup {
  /** Human name for the cluster, e.g. "Planets". */
  label: string;
  /** Model node ids that belong to the cluster. */
  nodeIds: string[];
}

export interface FlowchartNodeSpec {
  id: string;
  type?: string;
  position?: { x: number; y: number };
  data?: {
    title?: string;
    label?: string;
    content?: string;
    icon?: string;
    imageUrl?: string;
    imageQuery?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface FlowchartResponse {
  nodes?: FlowchartNodeSpec[];
  edges?: FlowchartEdgeSpec[];
  layoutDirection?: string;
  layout?: "mindmap" | "linear" | "tree";
  connections?: FlowchartConnection[];
  /** Optional clusters the backend suggests wrapping in a group frame. */
  groups?: FlowchartGroup[];
  decision?: { structure: "sequential" | "branching" | "cyclical"; confidence: number };
  // action: "chat"
  response?: string;
  // action: "kanban"
  tasks?: Array<{ title: string; description?: string; priority?: string }>;
  error?: string;
}

export interface PathExplanation {
  summary: string;
  conclusion: string;
  citations: { id: string; snippet: string }[];
  confidence: number;
}

export interface LinkSuggestion {
  label: string;
  explanation: string;
  confidence: number;
}

export interface InferLinkResponse {
  suggestions: LinkSuggestion[];
  sourceQuote?: string;
  targetQuote?: string;
}

// Each browser is one anonymous "visitor": a random UUID created on first load and kept in
// localStorage. It is sent as the X-Visitor-Id header on every request, and the backend scopes
// all cards, links, ratings, weights and settings to it. This identifies a browser; it does not
// authenticate it.
const VISITOR_ID_KEY = "nautilus-visitor-id";
let memoryVisitorId: string | null = null;

function newUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function getVisitorId(): string {
  if (memoryVisitorId) return memoryVisitorId;
  try {
    const stored = localStorage.getItem(VISITOR_ID_KEY);
    if (stored) {
      memoryVisitorId = stored;
      return stored;
    }
  } catch {
    // localStorage unavailable (private browsing, etc.) - fall through to a per-tab id.
  }
  memoryVisitorId = newUuid();
  try {
    localStorage.setItem(VISITOR_ID_KEY, memoryVisitorId);
  } catch {
    // Not persisted: this visitor's data is only reachable until the tab closes.
  }
  return memoryVisitorId;
}

const RAW_API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ??
  // One container serves the SPA and the API together, so production uses the
  // same origin (and an empty prefix). Local dev still talks to uvicorn.
  (import.meta.env.DEV ? "http://localhost:8000" : "");

// Requests append paths that already start with "/", so a trailing slash in
// VITE_API_URL would produce "//generate-card" and a 404.
const API_BASE_URL = RAW_API_BASE_URL.replace(/\/+$/, "");

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseErrorDetail(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    // response wasn't JSON - fall through to generic message
  }
  if (res.status === 429) {
    return "The AI model is rate-limited right now. Your text is safe - wait a few seconds and try again.";
  }
  if (res.status >= 500) {
    return "The backend hiccupped while answering. Your board is safe - try again.";
  }
  return `Request failed with status ${res.status}`;
}

/* Requests that are already in flight are shared. Double-clicking Generate, or
   a slow render firing twice, no longer sends two model calls for one prompt. */
const inflight = new Map<string, Promise<unknown>>();

function dedupe<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = run().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

/** fetch() that always identifies the visitor.
 *
 * Every request has a deadline, and transient transport failures are retried
 * once. Without this a stalled connection left "Generate" spinning forever,
 * and a single dropped packet looked like a permanent failure. Generation calls
 * opt into a long deadline and no retry: retrying a paid model call would
 * produce two cards.
 */
type FetchOptions = {
  /** Abort the request after this many milliseconds. */
  timeoutMs?: number;
  /** Extra attempts after a network error or a 502/503/504. */
  retries?: number;
};

const DEFAULT_TIMEOUT_MS = 25_000;
const LONG_TIMEOUT_MS = 150_000;

function isRetryableStatus(status: number) {
  return status === 502 || status === 503 || status === 504;
}

async function apiFetch(path: string, init: RequestInit = {}, options: FetchOptions = {}): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? 1;
  const headers = new Headers(init.headers);
  headers.set("X-Visitor-Id", getVisitorId());

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
      });
      if (isRetryableStatus(response.status) && attempt < retries) {
        lastError = new ApiError(`Backend unavailable (${response.status})`, response.status);
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      const aborted = error instanceof DOMException && error.name === "AbortError";
      if (aborted) {
        throw new ApiError(
          "The backend took too long to answer. Check that it is running, then try again.",
          0,
        );
      }
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastError) console.warn("API request failed:", lastError);
  throw new ApiError("Could not reach the backend. Is it running?", 0);
}

/** Generate a new knowledge card from a prompt, and auto-link it against every existing card. */
export function generateCard(prompt: string, thinking = false): Promise<GenerateCardResponse> {
  return dedupe(`card:${thinking ? "deep:" : ""}${prompt.trim().toLowerCase()}`, async () => {
    const res = await apiFetch("/generate-card", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, thinking }),
    }, { timeoutMs: LONG_TIMEOUT_MS, retries: 0 });
    if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
    return res.json();
  });
}

/** Generate a multi-node flowchart (or a chat reply / kanban tasks, per action). */
export function generateFlowchart(
  prompt: string,
  layoutDirection: string = "TB",
  existingNodes: FlowchartNodeContext[] = [],
  thinking = false,
): Promise<FlowchartResponse> {
  return dedupe(`flow:${thinking ? "deep:" : ""}${layoutDirection}:${existingNodes.length}:${prompt.trim().toLowerCase()}`, async () => {
    const res = await apiFetch("/generate-flowchart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, action: "flowchart", layoutDirection, existingNodes, thinking }),
    }, { timeoutMs: LONG_TIMEOUT_MS, retries: 0 });
    if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
    return res.json();
  });
}

/** Explain the narrative that connects a chain of selected nodes. */
export async function explainPath(path: { id: string; title: string }[]): Promise<PathExplanation> {
  const res = await apiFetch("/explain-path", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }, { timeoutMs: LONG_TIMEOUT_MS, retries: 0 });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

/** Suggest relationship labels for a manually drawn link between two nodes. */
export async function inferLink(sourceTitle: string, targetTitle: string): Promise<InferLinkResponse> {
  const res = await apiFetch("/infer-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sourceTitle, targetTitle }),
  }, { timeoutMs: LONG_TIMEOUT_MS, retries: 0 });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

/** Delete a card server-side (cascades to its links). Safe to call even if the card no longer exists. */
export async function deleteCard(cardId: number): Promise<void> {
  const res = await apiFetch(`/card/${cardId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw new ApiError(await parseErrorDetail(res), res.status);
  }
}

/** Every Converge card stored for this visitor, across all boards. */
export async function listCards(): Promise<StoredCard[]> {
  const res = await apiFetch("/cards");
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

/** Wipes cards, links, and ratings server-side. Personalized weights and settings are preserved. */
export async function clearCanvasData(): Promise<void> {
  const res = await apiFetch("/canvas", { method: "DELETE" });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
}

/* --- Boards ----------------------------------------------------------------
   One board is one canvas: name/icon plus React Flow nodes and edges. The
   browser keeps a localStorage copy for instant loads; these calls mirror it
   into the database so it survives a cleared cache or another device. */

export interface BoardMeta {
  id: string;
  name: string;
  icon: string;
  created_at: string;
  updated_at: string;
}

export interface BoardData {
  nodes: unknown[];
  edges: unknown[];
}

export interface BoardRecord extends BoardMeta {
  data: Partial<BoardData>;
}

export interface BoardPatch {
  name?: string;
  icon?: string;
  data?: BoardData;
}

export async function listBoards(): Promise<BoardMeta[]> {
  const res = await apiFetch("/boards");
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

export async function getBoard(boardId: string): Promise<BoardRecord> {
  const res = await apiFetch(`/boards/${encodeURIComponent(boardId)}`);
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

/** Create or patch a board. Omitted fields keep their stored value. */
export async function saveBoard(boardId: string, patch: BoardPatch): Promise<BoardMeta> {
  const res = await apiFetch(`/boards/${encodeURIComponent(boardId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new ApiError(await parseErrorDetail(res), res.status);
  return res.json();
}

export async function deleteBoard(boardId: string): Promise<void> {
  const res = await apiFetch(`/boards/${encodeURIComponent(boardId)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) {
    throw new ApiError(await parseErrorDetail(res), res.status);
  }
}

export { ApiError, API_BASE_URL };
