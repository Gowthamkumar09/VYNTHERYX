"""RepeatMem SDK – scope‑aware in‑memory retrieval.

Provides a simple class `RepeatMem` with methods to add items tagged by a scope
and to query all items belonging to a specific scope. When run as a module it
executes a short demo.
"""

from __future__ import annotations
import json
import sys
from typing import List

class RepeatMem:
    """In‑memory store that groups items by an explicit *scope* string.

    The store guarantees that a query for a scope returns **all** items that were
    added under that exact scope, without scanning unrelated scopes.
    """

    def __init__(self) -> None:
        self._store: List[dict[str, str]] = []

    def add_item(self, scope: str, content: str) -> None:
        """Add *content* under *scope*.

        Args:
            scope: Identifier for the logical group (must be a string).
            content: The memory item to store (must be a string).
        Raises:
            TypeError: If either argument is not a string.
        """
        if not isinstance(scope, str):
            raise TypeError("scope must be a string")
        if not isinstance(content, str):
            raise TypeError("content must be a string")
        self._store.append({"scope": scope, "content": content})

    def query(self, scope: str) -> List[str]:
        """Return all contents whose scope exactly matches *scope*.

        Args:
            scope: The scope to retrieve.
        Returns:
            List of content strings; empty list if no matches.
        """
        if not isinstance(scope, str):
            raise TypeError("scope must be a string")
        return [item["content"] for item in self._store if item["scope"] == scope]


def _demo() -> None:
    rm = RepeatMem()
    rm.add_item("project-alpha", "Design doc")
    rm.add_item("project-alpha", "Initial prototype")
    rm.add_item("project-beta", "Requirements")
    result = rm.query("project-alpha")
    print(f"Scope 'project-alpha' items: {result}")

if __name__ == "__main__":
    _demo()
