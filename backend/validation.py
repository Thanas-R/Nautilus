from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class PromptRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=6000)
    # Thinking mode: slower, much deeper card content.
    thinking: bool = False


class Card(BaseModel):
    title: str

    # FRONT (collapsed card)
    previewSummary: str
    previewBullets: List[str]

    # BACK (expanded card)
    details: str

    # LINKING DATA
    applications: List[str]
    analogy: str
    corePrinciples: List[str]
    mechanism: List[str]
    examples: List[str]
    misconceptions: List[str]
    constraints: List[str]
    problemPatterns: str
    formalStructure: List[str]

    # Optional direct image link the model wants shown on the card.
    imageUrl: Optional[str] = None


class StoredCard(BaseModel):
    id: int
    data: Card


class LinkRecord(BaseModel):
    lid: str
    card_a_id: int
    card_b_id: int
    similarity: float
    field_scores: Dict[str, float]
    is_boundary: bool
    top3_fields: List[str]
    short_label: str
    reason: str


class LinkRecordPersonalized(LinkRecord):
    user_similarity: float


class GenerateCardResponse(BaseModel):
    card: StoredCard
    links: List[LinkRecord]


class RatingRequest(BaseModel):
    lid: str = Field(pattern=r"^\d+ <-> \d+$", max_length=40)
    rating: float = Field(ge=0, le=100)


class SettingsUpdate(BaseModel):
    batch_size: Optional[int] = Field(default=None, ge=1, le=365)


class FlowchartNodeContext(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    type: Optional[str] = Field(default=None, max_length=32)
    data: Optional[Dict[str, Any]] = None
    # Canvas geometry so the models know where existing cards sit and how big they are.
    position: Optional[Dict[str, float]] = None
    width: Optional[float] = None
    height: Optional[float] = None


class FlowchartRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=6000)
    action: str = Field(default="flowchart", pattern="^(flowchart|chat|kanban)$")
    layoutDirection: str = Field(default="TB", pattern="^(TB|LR)$")
    existingNodes: List[FlowchartNodeContext] = Field(default_factory=list, max_length=120)
    # Thinking mode: slower, much deeper cards and answers.
    thinking: bool = False


class PathExplainRequest(BaseModel):
    # Ordered chain of {id, title} for the selected nodes.
    path: List[Dict[str, str]] = Field(min_length=1, max_length=40)


class InferLinkRequest(BaseModel):
    sourceTitle: str = Field(min_length=1, max_length=200)
    targetTitle: str = Field(min_length=1, max_length=200)


class BoardUpsert(BaseModel):
    """Patch for one board. Omitted fields keep their stored value."""

    name: Optional[str] = Field(default=None, max_length=120)
    icon: Optional[str] = Field(default=None, max_length=40)
    # {"nodes": [...], "edges": [...]}; 8 MB is far above a real canvas.
    data: Optional[Dict[str, Any]] = None
