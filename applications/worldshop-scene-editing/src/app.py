class WorldShopEngine:
    def __init__(self):
        self.chunks = []
        self.history = []

    def generate_chunk(self, content: str) -> int:
        self.history.append(list(self.chunks))
        self.chunks.append(content)
        return len(self.chunks) - 1

    def edit_chunk(self, chunk_id: int, new_content: str) -> bool:
        if 0 <= chunk_id < len(self.chunks):
            self.history.append(list(self.chunks))
            self.chunks[chunk_id] = new_content
            return True
        return False

    def rollback(self) -> bool:
        if self.history:
            self.chunks = self.history.pop()
            return True
        return False

if __name__ == "__main__":
    engine = WorldShopEngine()
    c_id = engine.generate_chunk("Forest Chunk A")
    print(f"Generated chunk {c_id}: {engine.chunks[c_id]}")
    engine.edit_chunk(c_id, "Desert Chunk A")
    print(f"After edit: {engine.chunks[c_id]}")