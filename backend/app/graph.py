"""LangGraph stateless workflow: Retrieve -> Process -> Answer.

No checkpointer, no conversation memory, no chat state. Every question is
handled as a fully independent request. Uses Gemini API only.
"""
from __future__ import annotations

from typing import List
from typing_extensions import TypedDict

from langchain_core.documents import Document
from langchain_core.messages import HumanMessage
from langchain_google_genai import ChatGoogleGenerativeAI
from langgraph.graph import StateGraph, END

from app.config import CHAT_MODEL, GEMINI_API_KEY, require_gemini_key
from app.retriever import retrieve


class AgentState(TypedDict):
    question: str
    retrieved: List[Document]
    context: str
    answer: str
    citations: List[str]


_llm = None


def _get_llm():
    global _llm
    if _llm is None:
        require_gemini_key()
        _llm = ChatGoogleGenerativeAI(
            model=CHAT_MODEL,
            google_api_key=GEMINI_API_KEY,
            temperature=0,
        )
    return _llm


# ---------------------------------------------------------------------------
# Node 1: Retrieve relevant information (vector + keyword + SQLite)
# ---------------------------------------------------------------------------
def retrieve_node(state: AgentState):
    question = state["question"]
    docs = retrieve(question)
    return {"retrieved": docs}


# ---------------------------------------------------------------------------
# Node 2: Process - combine and organize retrieved evidence with citations
# ---------------------------------------------------------------------------
def process_node(state: AgentState):
    docs = state.get("retrieved", [])
    parts = []
    citations = []
    seen = set()
    for d in docs:
        cite = d.metadata.get("citation", d.metadata.get("source_file", "unknown"))
        parts.append(f"Source: {cite}\n{d.page_content}")
        if cite not in seen:
            seen.add(cite)
            citations.append(cite)
    context = "\n\n---\n\n".join(parts) if parts else "No relevant sources found."
    return {"context": context, "citations": citations}


# ---------------------------------------------------------------------------
# Node 3: Answer - generate the final answer using Gemini API
# ---------------------------------------------------------------------------
def answer_node(state: AgentState):
    llm = _get_llm()
    context = state.get("context", "No relevant sources found.")
    prompt = (
        "You are a helpful assistant answering questions about Media Wave Interactive (MWI).\n"
        "Answer using ONLY the provided context sources. Do not use any prior conversation.\n"
        "Every claim must be backed by a citation in the exact format shown in the source "
        "(e.g. [DOC: file#p2], [SQL: table:pk], [LOG: file:line], [EMAIL: id], [SLACK: id]).\n"
        "If the answer cannot be determined from the context, reply exactly with:\n"
        "Insufficient evidence found in the dataset.\n\n"
        f"Question: {state['question']}\n\n"
        f"Context:\n{context}\n\n"
        "Return your answer in this exact format:\n"
        "Answer: <your answer with citations>\n"
        "Evidence:\n"
        "- <source filename / record ID / page number>: <supporting extracted information>\n"
        "- ...\n"
    )
    resp = llm.invoke([HumanMessage(content=prompt)])
    content = resp.content
    if isinstance(content, str):
        answer = content
    elif isinstance(content, list):
        # Gemini may return structured parts: [{'type':'text','text':'...'}, ...]
        parts = []
        for part in content:
            if isinstance(part, dict) and part.get('type') == 'text':
                parts.append(part.get('text', ''))
            elif isinstance(part, str):
                parts.append(part)
        answer = "\n".join(parts)
    else:
        answer = str(content)
    return {"answer": answer, "citations": state.get("citations", [])}


def build_graph():
    builder = StateGraph(AgentState)
    builder.add_node("retrieve", retrieve_node)
    builder.add_node("process", process_node)
    builder.add_node("answer", answer_node)
    builder.set_entry_point("retrieve")
    builder.add_edge("retrieve", "process")
    builder.add_edge("process", "answer")
    builder.add_edge("answer", END)
    # Stateless: no checkpointer.
    return builder.compile()


# Compile once at import time.
graph = build_graph()
